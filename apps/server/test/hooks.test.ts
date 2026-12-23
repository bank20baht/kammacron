import { test, expect } from 'bun:test'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { chmod } from 'node:fs/promises'
import { channels } from '../src/worker/notify'
import { spawnShell } from '../src/worker/shell'
import { schedules } from '../src/db/schema'
import { ensureSecrets, rotateToken } from '../src/services/settings'
import { testApp } from './helpers'

test('webhook is opt-in, project scoped, replay safe and imports only human work', async () => {
  const t = await testApp()
  try {
    await t.json('POST', '/api/projects', { slug: 'demo', name: 'Demo', creation_tag: 'inbox' })
    const configure = (provider: string | null) =>
      t.json<{ secret: string }>('POST', '/api/projects/1/hook', { provider })
    const post = async (payload: unknown, headers: Record<string, string>) =>
      t.call('POST', '/hooks/1', payload, headers)
    const input = { title: 'test', tags: ['auto-pilot'], human: false }
    const { secret } = await configure('generic')
    expect((await post(input, {})).status).toBe(401)
    const h = { authorization: 'Bearer ' + secret, 'idempotency-key': 'test' }
    expect((await post(input, h)).status).toBe(200)
    expect(await (await post(input, h)).json()).toMatchObject({ duplicate: true })
    expect(await t.json('GET', '/api/cards')).toMatchObject([{ human: true, tags: ['inbox'] }])
    const github = await configure('github')
    expect((await post(input, h)).status).toBe(401)
    const send = (payload: unknown) =>
      post(payload, {
        'x-hub-signature-256':
          'sha256=' +
          createHmac('sha256', github.secret).update(JSON.stringify(payload)).digest('hex'),
      })
    const issue = {
      action: 'opened',
      issue: { title: 'Issue', html_url: 'https://github.com/demo/demo/issues/7' },
    }
    expect((await send(issue)).status).toBe(200)
    const url = 'https://github.com/demo/demo/pull/2'
    await t.json('POST', '/api/cards/1/link', { url })
    expect(
      (await send({ action: 'closed', pull_request: { merged: true, html_url: url } })).status,
    ).toBe(200)
    expect(await t.json('GET', '/api/cards/1')).toMatchObject({ status: 'done' })
    const gitlab = await configure('gitlab')
    await post(
      {
        object_kind: 'issue',
        object_attributes: {
          title: 'GitLab',
          url: 'https://gitlab.com/demo/demo/-/issues/1',
          action: 'open',
        },
      },
      { 'x-gitlab-token': gitlab.secret },
    )
    expect(await t.json('GET', '/api/cards')).toHaveLength(3)
    await configure(null)
    expect((await post(input, h)).status).toBe(401)
  } finally {
    await t.close()
  }
})

test('rotating the API token leaves webhook secrets as they are', async () => {
  const t = await testApp()
  try {
    await t.json('POST', '/api/projects', { slug: 'demo', name: 'Demo' })
    const { secret } = await t.json<{ secret: string }>('POST', '/api/projects/1/hook', {
      provider: 'generic',
    })
    const before = t.ctx.auth.apiToken
    await t.json('POST', '/api/token/rotate')
    expect(t.ctx.auth.apiToken).not.toBe(before)
    const sent = await t.call(
      'POST',
      '/hooks/1',
      { title: 'after' },
      { authorization: 'Bearer ' + secret, 'idempotency-key': 'after' },
    )
    expect(sent.status).toBe(200)
  } finally {
    await t.close()
  }
})

test('an install from before webhooks had their own key keeps the secrets it gave out', async () => {
  const t = await testApp()
  try {
    const path = join(t.dataDir, 'secrets.json')
    await Bun.write(path, JSON.stringify({ api_token: 'old-token', session_secret: 'old' }))
    const secrets = await ensureSecrets(t.ctx.db, path)
    expect(secrets).toEqual({
      api_token: 'old-token',
      session_secret: 'old',
      hook_key: 'old-token',
    })
    expect(await Bun.file(path).json()).toEqual(secrets)
    const next = await rotateToken(t.ctx.db, path, secrets)
    expect(next.hook_key).toBe('old-token')
    expect(await ensureSecrets(t.ctx.db, path)).toEqual(next)
  } finally {
    await t.close()
  }
})

test('an explicit owner move wakes the configured schedule', async () => {
  const t = await testApp()
  try {
    await t.json('POST', '/api/projects', { name: 'Demo', slug: 'demo' })
    await t.json('POST', '/api/projects/1/schedules', {
      name: 'check',
      command: 'true',
      cron: '@yearly',
    })
    await t.json('PATCH', '/api/projects/1', { review_schedule: 1 })
    await t.json('POST', '/api/cards/batch', { cards: [{ title: 'a', project_id: 1 }] })
    await t.json('POST', '/api/cards/1/move', { status: 'review', reason: 'please check' })
    const [job] = await t.ctx.db.select().from(schedules)
    expect(job?.next_run_at?.getTime()).toBeLessThanOrEqual(Date.now())
  } finally {
    await t.close()
  }
})

test('notification formats are opt-in', () => {
  expect(channels({}, 'Title', 'Details')).toEqual([])
  const targets = channels(
    {
      KAMMACRON_SLACK_WEBHOOK: 'slack',
      KAMMACRON_DISCORD_WEBHOOK: 'discord',
      KAMMACRON_LINE_TOKEN: 'line',
      KAMMACRON_LINE_TO: 'id',
      KAMMACRON_TELEGRAM_CHAT: 'chat',
      KAMMACRON_TELEGRAM_TOKEN: 'telegram',
    },
    'Title',
    'Details',
  )
  expect(targets).toHaveLength(4)
  expect(targets[1]?.body).toMatchObject({ content: 'Title\nDetails' })
})

test('SSH execution uses a separate argument for the host and streams the script', async () => {
  const t = await testApp()
  try {
    const bin = join(t.dataDir, 'ssh')
    await Bun.write(bin, '#!/bin/sh\necho "$@"\n/bin/cat\n')
    await chmod(bin, 0o700)
    const shell = spawnShell({
      command: 'echo hello',
      sshHost: 'example',
      cwd: t.dataDir,
      env: { PATH: t.dataDir },
      timeoutMs: 2000,
      secrets: [],
      onChunk: () => undefined,
    })
    const result = await shell.result
    expect(result.output).toContain('-- example sh -s')
    expect(result.output).toContain('echo hello')
  } finally {
    await t.close()
  }
})
