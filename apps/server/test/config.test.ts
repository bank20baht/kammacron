import { test, expect } from 'bun:test'
import { testApp, must } from './helpers'
import { parseConfig } from '../src/services/config'
import { cards, schedules } from '../src/db/schema'
import { moveCard } from '../src/services/cards'
import { eq } from 'drizzle-orm'
import { dual } from '../src/effect/bridge'

const template = { name: 'weekly', interval_minutes: 5, create_card: { title: 'Review notes' } }
test('config rejects ambiguous or malformed inputs', () => {
  for (const rows of [
    [template, template],
    [{ ...template, unexpected: true }],
    [{ ...template, command: 'true' }],
    [{ ...template, interval_minutes: -1 }],
  ]) {
    expect(() => parseConfig({ schedules: rows })).toThrow()
  }
})

test('plan, apply, and recurring human task in a project without a directory', async () => {
  const t = await testApp({ worker: true })
  try {
    await t.json('POST', '/api/projects', { name: 'Demo', slug: 'demo' })
    const sync = (apply: boolean, items: unknown[] = [template]) =>
      t.json<{ changes: { action: string }[] }>('POST', '/api/projects/1/config', {
        config: { schedules: items },
        apply,
      })
    expect((await sync(false)).changes[0]?.action).toBe('create')
    expect(await t.ctx.db.select().from(schedules)).toHaveLength(0)
    const failure = await sync(true, [
      template,
      { name: 'bad', cron: '@daily', playbook: 'missing' },
    ]).catch((e: unknown) => String(e))
    expect(failure).toContain('no playbook')
    expect(await t.ctx.db.select().from(schedules)).toHaveLength(0)
    await sync(true)
    expect((await sync(true)).changes[0]?.action).toBe('unchanged')
    const loop = must(t.ctx.scheduler)
    const fire = async () => {
      await t.ctx.db.update(schedules).set({ next_run_at: new Date(0) })
      await dual(loop.tick())
      await dual(loop.idle())
      return t.ctx.db.select().from(cards)
    }
    const [card] = await fire()
    expect(card).toMatchObject({ title: 'Review notes', human: true, status: 'todo' })
    expect(await fire()).toHaveLength(1)
    await dual(moveCard(t.ctx.db, must(card).id, { status: 'done' }))
    const [original] = await t.ctx.db.select().from(schedules)
    const job = must(original)
    const setPolicy = (duplicate: 'reopen' | 'always-create') =>
      t.ctx.db
        .update(schedules)
        .set({ create_card: { ...template.create_card, duplicate } })
        .where(eq(schedules.id, job.id))
    await setPolicy('reopen')
    expect((await fire())[0]?.status).toBe('todo')
    await setPolicy('always-create')
    expect(await fire()).toHaveLength(2)
  } finally {
    await t.close()
  }
})

test('a job turned on again waits for its next time; what went by while it was off is not run', async () => {
  const t = await testApp()
  try {
    await t.json('POST', '/api/projects', { name: 'Demo', slug: 'demo', repo_path: t.dataDir })
    type Row = { id: number; next_run_at: string | null }
    const add = (timing: object) =>
      t.json<Row>('POST', '/api/projects/1/schedules', { name: 'job', command: 'true', ...timing })
    const set = (id: number, enabled: boolean) =>
      t.json<Row>('PATCH', `/api/schedules/${String(id)}`, { enabled })
    const daily = await add({ cron: '0 19 * * *' })
    const hourly = await add({ interval_minutes: 60 })
    for (const { id } of [daily, hourly]) {
      await set(id, false)
      await t.ctx.db
        .update(schedules)
        .set({ next_run_at: new Date(Date.now() - 7 * 86_400_000) })
        .where(eq(schedules.id, id))
    }
    expect((await set(daily.id, true)).next_run_at).toBe(daily.next_run_at)
    const inAnHour = Date.parse(must((await set(hourly.id, true)).next_run_at)) - Date.now()
    expect(Math.round(inAnHour / 60_000)).toBe(60)

    // off and on before its time came: that time stays
    const soon = new Date(Date.now() + 5 * 60_000)
    await t.ctx.db.update(schedules).set({ next_run_at: soon }).where(eq(schedules.id, hourly.id))
    await set(hourly.id, false)
    expect((await set(hourly.id, true)).next_run_at).toBe(soon.toISOString())
  } finally {
    await t.close()
  }
})

test('suspension follows consecutive failures and missed jobs can skip', async () => {
  const t = await testApp({ worker: true })
  try {
    await t.json('POST', '/api/projects', { name: 'Demo', slug: 'demo', repo_path: t.dataDir })
    await t.json('POST', '/api/projects/1/schedules', {
      name: 'fails',
      command: 'false',
      suspend_after_failures: 1,
    })
    await t.json('POST', '/api/projects/1/schedules', {
      name: 'late',
      command: 'false',
      missed: 'skip',
    })
    await t.ctx.db
      .update(schedules)
      .set({ next_run_at: new Date(0) })
      .where(eq(schedules.name, 'late'))
    const loop = must(t.ctx.scheduler)
    await dual(loop.tick())
    await dual(loop.idle())
    const rows = await t.ctx.db.select().from(schedules)
    expect(rows.find((s) => s.name === 'fails')).toMatchObject({ enabled: false, fail_streak: 1 })
    expect(rows.find((s) => s.name === 'late')).toMatchObject({
      enabled: true,
      fail_streak: 0,
      last_result: 'skipped missed time',
    })
  } finally {
    await t.close()
  }
})

type Plan = { changes: { name: string; action: string; fields: string[] }[] }

test('a key taken out of the file goes back to its default, the failure card`s tags too', async () => {
  const t = await testApp()
  try {
    await t.json('POST', '/api/projects', { name: 'Demo', slug: 'demo', repo_path: t.dataDir })
    const sync = (apply: boolean, item: object) =>
      t.json<Plan>('POST', '/api/projects/1/config', { config: { schedules: [item] }, apply })
    const bare = { name: 'tests', interval_minutes: 60, command: 'bun test' }
    const full = {
      ...bare,
      retries: 2,
      overlap: 'queue',
      timeout_minutes: 5,
      missed: 'skip',
      backoff: 'exponential',
      suspend_after_failures: 5,
      notify_after_failures: 3,
      on_failure: { create_card: true, tags: ['ci'] },
    }
    await sync(true, full)
    const [made] = await t.ctx.db.select().from(schedules)
    expect(made).toMatchObject({ retries: 2, overlap: 'queue', card_tags: ['ci'] })

    // the plan says what the file no longer says, and the apply takes it back
    const plan = await sync(false, bare)
    expect(plan.changes[0]?.action).toBe('update')
    expect([...must(plan.changes[0]).fields].sort().join(' ')).toBe(
      'backoff card_tags missed notify_after_failures overlap retries suspend_after_failures timeout_minutes',
    )
    await sync(true, bare)
    const [after] = await t.ctx.db.select().from(schedules)
    expect(after).toMatchObject({
      retries: 0,
      overlap: 'skip',
      timeout_minutes: null,
      missed: 'run-once',
      backoff: 'linear',
      suspend_after_failures: null,
      notify_after_failures: null,
      card_tags: [],
    })
    expect((await sync(false, bare)).changes[0]?.action).toBe('unchanged')
  } finally {
    await t.close()
  }
})

test('a job made through the API and a file that says the same of it agree', async () => {
  const t = await testApp()
  try {
    await t.json('POST', '/api/projects', { name: 'Demo', slug: 'demo', repo_path: t.dataDir })
    const sync = (apply: boolean, item: object) =>
      t.json<Plan>('POST', '/api/projects/1/config', { config: { schedules: [item] }, apply })
    const command = { name: 'tests', cron: '0 9 * * *', command: 'bun test' }
    const agent = { name: 'review', interval_minutes: 30, agent: 'codex', prompt: 'Review it' }
    for (const job of [command, agent]) {
      await t.json('POST', '/api/projects/1/schedules', job)
      // the defaults a file falls back on are the ones a new job has
      expect((await sync(false, job)).changes[0]).toMatchObject({ action: 'unchanged', fields: [] })
    }
    // changed in the web app since: the file wins, and says where it differs
    await t.json('PATCH', '/api/schedules/1', { retries: 3, model: 'x' })
    expect((await sync(false, command)).changes[0]?.fields.sort()).toEqual(['model', 'retries'])
  } finally {
    await t.close()
  }
})

test('on or off is left as it is by a file that does not say, and set by one that does', async () => {
  const t = await testApp()
  try {
    await t.json('POST', '/api/projects', { name: 'Demo', slug: 'demo', repo_path: t.dataDir })
    const sync = (item: object) =>
      t.json<Plan>('POST', '/api/projects/1/config', {
        config: { schedules: [item] },
        apply: true,
      })
    const job = { name: 'tests', interval_minutes: 60, command: 'bun test' }
    await sync(job)
    // turned off by a person, or by the worker after it failed too often
    await t.json('PATCH', '/api/schedules/1', { enabled: false })
    expect((await sync(job)).changes[0]?.action).toBe('unchanged')
    expect((await t.ctx.db.select().from(schedules))[0]?.enabled).toBe(false)
    expect((await sync({ ...job, enabled: true })).changes[0]?.fields).toEqual(['enabled'])
    expect((await t.ctx.db.select().from(schedules))[0]?.enabled).toBe(true)
  } finally {
    await t.close()
  }
})

test('the failure card`s tags: `on_failure` names them, else `card_tags` does', () => {
  const tags = (extra: object) =>
    parseConfig({ schedules: [{ name: 'j', interval_minutes: 5, command: 'true', ...extra }] })
      .schedules[0]?.card_tags
  expect(tags({})).toEqual([])
  expect(tags({ card_tags: ['a'] })).toEqual(['a'])
  expect(tags({ on_failure: { create_card: true, tags: ['ci'] } })).toEqual(['ci'])
  // the key alone asks for nothing a failing job does not do already
  expect(tags({ on_failure: { create_card: true } })).toEqual([])
  expect(tags({ card_tags: ['a'], on_failure: { create_card: true } })).toEqual(['a'])
})
