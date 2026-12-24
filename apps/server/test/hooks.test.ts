import { runService } from '../src/effect/run'
import { describe, expect, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { chmod } from 'node:fs/promises'
import { channels } from '../src/worker/notify'
import { dockerMount, spawnShell } from '../src/worker/shell'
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
    const secrets = await runService(ensureSecrets(t.ctx.db, path))
    expect(secrets).toEqual({
      api_token: 'old-token',
      session_secret: 'old',
      hook_key: 'old-token',
    })
    expect(await Bun.file(path).json()).toEqual(secrets)
    const next = await runService(rotateToken(t.ctx.db, path, secrets))
    expect(next.hook_key).toBe('old-token')
    expect(await runService(ensureSecrets(t.ctx.db, path))).toEqual(next)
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

test('a project directory with a comma or a quote in its name is one field of the docker mount', () => {
  expect(dockerMount('/srv/app')).toBe('type=bind,source=/srv/app,target=/work')
  expect(dockerMount('/srv/a,b')).toBe('type=bind,"source=/srv/a,b",target=/work')
  expect(dockerMount('/srv/say "hi", ok')).toBe(
    'type=bind,"source=/srv/say ""hi"", ok",target=/work',
  )
})

describe('a command and what it leaves running', () => {
  const run = (command: string, timeoutMs = 20_000, secrets: string[] = []) => {
    const chunks: string[] = []
    const shell = spawnShell({
      command,
      cwd: '/tmp',
      env: { PATH: process.env['PATH'] ?? '' },
      timeoutMs,
      secrets,
      onChunk: (text) => void chunks.push(text),
    })
    return shell.result.then((result) => ({ ...result, chunks }))
  }

  test('it is over when its shell exits, not when a process it left behind lets go of the output', async () => {
    const began = Date.now()
    // the timeout is shorter than the process left behind: waiting for it would end as "timed out"
    const result = await run('sleep 6 & echo started', 3000)
    expect([result.exitCode, result.timedOut, result.stopped]).toEqual([0, false, false])
    expect(Date.now() - began).toBeLessThan(2500)
    expect(result.output).toContain('started')
    expect(result.output).toContain('left running')
  })

  test('everything the command itself wrote is kept, however much and however late', async () => {
    const much = await run('seq 1 60000; echo END')
    expect(much.chunks.join('').split('\n').filter(Boolean)).toHaveLength(60_001)
    expect(much.output.trimEnd().endsWith('END')).toBe(true)
    expect(much.output).not.toContain('left running')
    const slow = await run('echo one; sleep 0.6; echo two')
    expect(slow.output).toBe('one\ntwo\n')
  })

  test('a secret cut off by the early end is still redacted, and a real timeout is still one', async () => {
    const cut = await run('printf "token=sup3r-s3cret-value"; sleep 6 &', 20_000, [
      'sup3r-s3cret-value',
    ])
    expect(cut.output).toContain('token=[redacted]')
    expect(cut.chunks.join('')).not.toContain('sup3r')
    const late = await run('sleep 6', 500)
    expect(late.timedOut).toBe(true)
  })
})
