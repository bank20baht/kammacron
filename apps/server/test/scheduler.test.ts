import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Db } from '../src/db'
import { cards, comments, scheduleRuns, schedules, settings } from '../src/db/schema'
import { localTime } from '../src/services/limits'
import { must, testApp, type TestApp } from './helpers'

const project = (t: TestApp) =>
  t.json<{ id: number }>('POST', '/api/projects', {
    name: 'Scheduler test',
    slug: 'scheduler-test',
    repo_path: t.dataDir,
  })

const schedule = async (
  t: TestApp,
  projectId: number,
  name: string,
  nextAt: Date,
  command = 'true',
) => {
  const [row] = await t.ctx.db
    .insert(schedules)
    .values({
      project_id: projectId,
      name,
      command,
      interval_minutes: 10,
      next_run_at: nextAt,
    })
    .returning()
  return must(row)
}

/** A run of a command, as the worker writes one down. */
const timeOf = (row: typeof schedules.$inferSelect) => ({
  schedule_id: row.id,
  project_id: row.project_id,
  schedule_name: row.name,
  kind: 'command' as const,
})

const waitForRun = async (
  t: TestApp,
  id: number,
  ready = (row: typeof schedules.$inferSelect) => row.last_exit_code === 0,
) => {
  const end = Date.now() + 3000
  while (Date.now() < end) {
    const [row] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, id))
    if (row && ready(row)) return row
    await Bun.sleep(20)
  }
  throw new Error(`schedule ${String(id)} did not run promptly`)
}

test('a previously saved cron job wakes the worker when its timer becomes due', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const deadline = new Date(Date.now() + 1200)
    const saved = await schedule(t, id, 'Timer only', deadline)
    await must(t.ctx.scheduler).start()
    await must(t.ctx.scheduler).tick()
    const [waiting] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, saved.id))
    expect(must(waiting).last_run_at).toBeNull()

    const ran = await waitForRun(t, saved.id)
    expect(must(ran.last_run_at).getTime()).toBeGreaterThanOrEqual(deadline.getTime())
    expect(must(ran.next_run_at).getTime()).toBeGreaterThan(deadline.getTime())
  } finally {
    await t.close()
  }
})

test('a command does not wait for another of its project that is still going', async () => {
  const t = await testApp({ worker: true })
  const release = join(t.dataDir, 'release')
  try {
    const { id } = await project(t)
    const first = await schedule(
      t,
      id,
      'Blocking',
      new Date(),
      'while [ ! -f release ]; do sleep 0.05; done',
    )
    const scheduler = must(t.ctx.scheduler)
    await scheduler.start()
    await waitForRun(t, first.id, (row) => row.last_run_at !== null)

    const second = await schedule(t, id, 'Added while busy', new Date())
    await waitForRun(t, second.id)
    const [busy] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, first.id))
    expect(must(busy).last_result).toBe('running')

    await writeFile(release, '')
    await waitForRun(t, first.id)
  } finally {
    try {
      await writeFile(release, '')
    } finally {
      await t.close()
    }
  }
})

test('a committed schedule change replaces a later timer and keeps the other job waiting', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const later = new Date(Date.now() + 60_000)
    const unchanged = await schedule(t, id, 'Later', later)
    const moved = await schedule(t, id, 'Moved', later)
    const scheduler = must(t.ctx.scheduler)
    await scheduler.start()
    await scheduler.tick()

    const earlier = new Date(Date.now() + 400)
    await t.ctx.db.update(schedules).set({ next_run_at: earlier }).where(eq(schedules.id, moved.id))

    const ran = await waitForRun(t, moved.id)
    expect(must(ran.last_run_at).getTime()).toBeGreaterThanOrEqual(earlier.getTime())
    const [waiting] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, unchanged.id))
    expect(must(waiting).last_run_at).toBeNull()
  } finally {
    await t.close()
  }
})

const timesOf = (t: TestApp, scheduleId: number) =>
  t.ctx.db.select().from(scheduleRuns).where(eq(scheduleRuns.schedule_id, scheduleId))

test('every time a command runs is kept, with how it ended, and the calendar lists it', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const good = await schedule(t, id, 'Good', new Date(), 'true')
    const bad = await schedule(t, id, 'Bad', new Date(), 'exit 3')
    await must(t.ctx.scheduler).start()
    await waitForRun(t, good.id)
    await waitForRun(t, bad.id, (row) => row.last_exit_code === 3)

    const [ok] = await timesOf(t, good.id)
    expect(must(ok).status).toBe('succeeded')
    expect(must(ok).exit_code).toBe(0)
    expect(must(ok).ended_at).not.toBeNull()
    const [failed] = await timesOf(t, bad.id)
    expect(must(failed).status).toBe('failed')
    expect(must(failed).exit_code).toBe(3)

    const from = new Date(Date.now() - 60_000).toISOString()
    const to = new Date(Date.now() + 60_000).toISOString()
    const cal = await t.json<{
      command_runs: { schedule_id: number; status: string; exit_code: number | null }[]
      command_days: { schedule_id: number; count: number; failed: number; day_start: string }[]
    }>('GET', `/api/calendar?from=${from}&to=${to}`)
    expect(
      cal.command_days.map((d) => [d.schedule_id, d.count, d.failed, d.day_start]).sort(),
    ).toEqual(
      [
        [good.id, 1, 0, from],
        [bad.id, 1, 1, from],
      ].sort(),
    )
    expect(cal.command_runs.map((r) => [r.schedule_id, r.status, r.exit_code]).sort()).toEqual(
      [
        [good.id, 'succeeded', 0],
        [bad.id, 'failed', 3],
      ].sort(),
    )
  } finally {
    await t.close()
  }
})

test('a command that was going when the process stopped is stale after the next start', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const row = await schedule(t, id, 'Cut short', new Date(Date.now() + 3_600_000))
    await t.ctx.db.insert(scheduleRuns).values(timeOf(row))
    await must(t.ctx.scheduler).start()
    const [left] = await timesOf(t, row.id)
    expect(must(left).status).toBe('stale')
    expect(must(left).ended_at).not.toBeNull()
  } finally {
    await t.close()
  }
})

test('an agent or playbook schedule leaves no command time: its runs and cards say it', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const [row] = await t.ctx.db
      .insert(schedules)
      .values({
        project_id: id,
        name: 'Playbook',
        playbook: 'default',
        interval_minutes: 10,
        next_run_at: new Date(),
      })
      .returning()
    await must(t.ctx.scheduler).start()
    await waitForRun(t, must(row).id, (r) => r.last_run_at !== null && r.last_result !== null)
    expect(await timesOf(t, must(row).id)).toEqual([])
  } finally {
    await t.close()
  }
})

test('a busy day is counted in the database: the calendar gets the day, not each time', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const row = await schedule(t, id, 'Often', new Date(Date.now() + 3_600_000))
    const from = new Date(Date.now() - 3 * 86_400_000)
    const at = (day: number, minute: number) =>
      new Date(from.getTime() + day * 86_400_000 + minute * 60_000)
    await t.ctx.db.insert(scheduleRuns).values([
      ...Array.from({ length: 40 }, (_, i) => ({
        ...timeOf(row),
        status: i < 3 ? ('failed' as const) : ('succeeded' as const),
        started_at: at(0, i),
        ended_at: at(0, i),
      })),
      { ...timeOf(row), status: 'succeeded', started_at: at(1, 5) },
      { ...timeOf(row), status: 'skipped', started_at: at(1, 6) },
    ])
    const cal = await t.json<{
      command_runs: { started_at: string }[]
      command_days: { count: number; failed: number; day_start: string }[]
    }>('GET', `/api/calendar?from=${from.toISOString()}&to=${at(3, 0).toISOString()}`)
    expect(cal.command_days.map((d) => [d.count, d.failed, d.day_start])).toEqual([
      [40, 3, at(0, 0).toISOString()],
      [1, 0, at(1, 0).toISOString()],
    ])
    expect(cal.command_runs.map((r) => new Date(r.started_at).toISOString())).toEqual([
      at(1, 5).toISOString(),
    ])
  } finally {
    await t.close()
  }
})

const job = async (
  t: TestApp,
  projectId: number,
  values: Partial<typeof schedules.$inferInsert>,
) => {
  const [row] = await t.ctx.db
    .insert(schedules)
    .values({
      project_id: projectId,
      name: 'Job',
      interval_minutes: 10,
      next_run_at: new Date(),
      ...values,
    })
    .returning()
  return must(row)
}

test('a failing command is tried again, and its time keeps what it printed', async () => {
  const t = await testApp({ worker: true })
  try {
    t.ctx.worker.retryDelayMs = 10
    const { id } = await project(t)
    // fails the first time, passes the second
    const flaky = await job(t, id, {
      command: 'echo try; [ -f seen ] || { touch seen; exit 7; }',
      retries: 2,
    })
    await must(t.ctx.scheduler).start()
    await waitForRun(t, flaky.id)
    const [time] = await timesOf(t, flaky.id)
    expect(must(time)).toMatchObject({ status: 'succeeded', attempts: 2, output: 'try' })
    expect(must(time).duration_ms).toBeGreaterThanOrEqual(0)
    expect(await t.ctx.db.select().from(cards)).toEqual([])

    const listed = await t.json<{ attempts: number; output: string }[]>(
      'GET',
      `/api/schedules/${String(flaky.id)}/runs`,
    )
    expect(listed.map((r) => [r.attempts, r.output])).toEqual([[2, 'try']])
  } finally {
    await t.close()
  }
})

test('Stop ends a command that is going: no card, and not counted as a failure', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const slow = await job(t, id, { command: 'sleep 30' })
    await must(t.ctx.scheduler).start()
    await waitForRun(t, slow.id, (row) => row.last_run_at !== null)
    while ((await t.call('POST', `/api/schedules/${String(slow.id)}/stop`)).status !== 200)
      await Bun.sleep(20)
    const ended = await waitForRun(t, slow.id, (row) => row.last_result === 'stopped')
    expect(ended.fail_streak).toBe(0)
    const [time] = await timesOf(t, slow.id)
    expect(must(time).status).toBe('stopped')
    expect(await t.ctx.db.select().from(cards)).toEqual([])
    expect((await t.call('POST', `/api/schedules/${String(slow.id)}/stop`)).status).toBe(409)
  } finally {
    await t.close()
  }
})

test('stopping kammacron ends the commands going: none is left running without it', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const slow = await job(t, id, { command: 'echo $$ > pid; sleep 30' })
    const scheduler = must(t.ctx.scheduler)
    await scheduler.start()
    const readPid = () => readFile(join(t.dataDir, 'pid'), 'utf8').catch(() => '')
    while (!(await readPid()).trim()) await Bun.sleep(20)
    const pid = Number((await readPid()).trim())
    const began = Date.now()
    await scheduler.stop()
    expect(Date.now() - began).toBeLessThan(4000)
    expect(() => process.kill(pid, 0)).toThrow()
    const [time] = await timesOf(t, slow.id)
    expect(must(time).status).toBe('stopped')
  } finally {
    await t.close()
  }
})

test('a time that comes while the last is still going is skipped, queued or run beside it', async () => {
  const t = await testApp({ worker: true })
  const release = join(t.dataDir, 'release')
  try {
    const { id } = await project(t)
    const wait = 'while [ ! -f release ]; do sleep 0.05; done'
    const skip = await job(t, id, { name: 'Skip', command: wait })
    const beside = await job(t, id, { name: 'Beside', command: wait, overlap: 'parallel' })
    const queued = await job(t, id, { name: 'Queue', command: wait, overlap: 'queue' })
    const scheduler = must(t.ctx.scheduler)
    await scheduler.start()
    for (const row of [skip, beside, queued])
      await waitForRun(t, row.id, (r) => r.last_run_at !== null)
    await t.ctx.db.update(schedules).set({ next_run_at: new Date() })
    const statuses = async (scheduleId: number) =>
      (await timesOf(t, scheduleId)).map((r) => r.status).sort()
    const end = Date.now() + 3000
    while (Date.now() < end && (await statuses(beside.id)).length < 2) await Bun.sleep(20)
    expect(await statuses(skip.id)).toEqual(['running', 'skipped'])
    expect(await statuses(beside.id)).toEqual(['running', 'running'])
    expect(await statuses(queued.id)).toEqual(['running'])

    await writeFile(release, '')
    while (Date.now() < end + 3000 && (await statuses(queued.id)).length < 2) await Bun.sleep(20)
    await scheduler.idle()
    expect(await statuses(queued.id)).toEqual(['succeeded', 'succeeded'])
  } finally {
    try {
      await writeFile(release, '')
    } finally {
      await t.close()
    }
  }
})

test('a job that keeps failing keeps one comment up to date, and passing again closes its card', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const row = await job(t, id, { name: 'Health', command: '[ -f ok ] || { echo down; exit 2; }' })
    const scheduler = must(t.ctx.scheduler)
    await scheduler.start()
    const again = async (streak: number) => {
      await t.ctx.db
        .update(schedules)
        .set({ next_run_at: new Date() })
        .where(eq(schedules.id, row.id))
      return waitForRun(t, row.id, (r) => r.fail_streak === streak && r.last_result !== 'running')
    }
    await waitForRun(t, row.id, (r) => r.fail_streak === 1)
    await again(2)
    const before = Date.now()
    const failingNow = await again(3)
    const cardId = must(failingNow.last_card_id)
    const said = await t.ctx.db.select().from(comments).where(eq(comments.card_id, cardId))
    expect(said.map((c) => c.body.split(',')[0])).toEqual([
      'down',
      'Still failing: 3 times in a row',
    ])
    // local time, as the rest of the board has it
    const at = / last at (.+?)\. /.exec(must(said.at(-1)).body)?.[1]
    expect([localTime(before), localTime(Date.now())]).toContain(must(at))

    await writeFile(join(t.dataDir, 'ok'), '')
    const passing = await again(0)
    expect(passing.last_card_id).toBeNull()
    const [card] = await t.ctx.db.select().from(cards).where(eq(cards.id, cardId))
    expect(must(card).status).toBe('done')
    const after = await t.ctx.db.select().from(comments).where(eq(comments.card_id, cardId))
    expect(must(after.at(-1)).body).toContain('Passing again')
    expect(after).toHaveLength(3)
  } finally {
    await t.close()
  }
})

test('a URL job passes on the status expected and keeps how long the answer took', async () => {
  const t = await testApp({ worker: true })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) =>
      new URL(request.url).pathname === '/ok'
        ? new Response('fine')
        : new Response('maintenance', { status: 503 }),
  })
  try {
    const { id } = await project(t)
    const base = `http://127.0.0.1:${String(server.port)}`
    const up = await t.json<{ id: number }>('POST', `/api/projects/${String(id)}/schedules`, {
      name: 'Up',
      url: `${base}/ok`,
      cron: '* * * * *',
    })
    const down = await t.json<{ id: number }>('POST', `/api/projects/${String(id)}/schedules`, {
      name: 'Down',
      url: `${base}/down`,
      cron: '* * * * *',
    })
    const refused = await t.call('POST', `/api/projects/${String(id)}/schedules`, {
      name: 'File',
      url: 'file:///etc/passwd',
    })
    expect(refused.status).toBe(422)
    await must(t.ctx.scheduler).start()
    await t.json('POST', `/api/schedules/${String(up.id)}/run-now`)
    await t.json('POST', `/api/schedules/${String(down.id)}/run-now`)
    const ok = await waitForRun(t, up.id)
    expect(ok.last_result).toMatch(/^HTTP 200 · \d+ ms$/)
    const failed = await waitForRun(t, down.id, (r) => r.fail_streak === 1)
    const [time] = await timesOf(t, down.id)
    expect(must(time)).toMatchObject({ status: 'failed', http_status: 503 })
    expect(must(time).output).toContain('maintenance')
    const [card] = await t.ctx.db
      .select()
      .from(cards)
      .where(eq(cards.id, must(failed.last_card_id)))
    expect(must(card).body).toContain('answered 503')
  } finally {
    await server.stop(true)
    await t.close()
  }
})

test('a URL job needs no project directory; a command in the same project says why it waits', async () => {
  const t = await testApp({ worker: true })
  // a megabyte of a failing page: only its start is read
  const page = `the reason is at the top\n${'x'.repeat(1024 * 1024)}`
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request) =>
      new URL(request.url).pathname === '/ok'
        ? new Response('fine')
        : new Response(page, { status: 500 }),
  })
  try {
    const { id } = await t.json<{ id: number }>('POST', '/api/projects', {
      name: 'Only checks',
      slug: 'only-checks',
    })
    const base = `http://127.0.0.1:${String(server.port)}`
    const add = (body: Record<string, unknown>) =>
      t.json<{ id: number }>('POST', `/api/projects/${String(id)}/schedules`, {
        cron: '* * * * *',
        ...body,
      })
    const up = await add({ name: 'Up', url: `${base}/ok` })
    const down = await add({ name: 'Down', url: `${base}/down` })
    const command = await add({ name: 'Needs a directory', command: 'true' })
    await must(t.ctx.scheduler).start()
    await t.json('POST', `/api/schedules/${String(up.id)}/run-now`)
    await t.json('POST', `/api/schedules/${String(down.id)}/run-now`)
    expect((await waitForRun(t, up.id)).last_result).toMatch(/^HTTP 200/)
    await waitForRun(t, down.id, (r) => r.fail_streak === 1)
    const [time] = await timesOf(t, down.id)
    expect(must(time).output).toContain('the reason is at the top')
    expect(must(time).output?.length).toBeLessThan(700)

    const refused = await t.call('POST', `/api/schedules/${String(command.id)}/run-now`)
    expect(await refused.json()).toMatchObject({ code: 'NO_REPO' })
    const now = Date.now()
    const range = `from=${new Date(now - 3_600_000).toISOString()}&to=${new Date(now + 3_600_000).toISOString()}`
    const cal = await t.json<{ jobs: { name: string; off: string | null }[] }>(
      'GET',
      `/api/calendar?${range}`,
    )
    const off = Object.fromEntries(cal.jobs.map((job) => [job.name, job.off]))
    expect(off).toMatchObject({ Up: null, Down: null, 'Needs a directory': 'no repo path' })
  } finally {
    await server.stop(true)
    await t.close()
  }
})

test('concurrent failures share the card, streak and notification', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const job = await schedule(t, id, 'parallel', new Date(), 'sleep 0.1; exit 2')
    await t.ctx.db.update(schedules).set({ overlap: 'parallel' }).where(eq(schedules.id, job.id))
    let notified = 0
    t.ctx.worker.notify = async () => {
      notified++
      await Bun.sleep(300)
    }
    const loop = must(t.ctx.scheduler)
    await loop.tick()
    await t.json('POST', '/api/schedules/' + String(job.id) + '/run-now')
    await loop.tick()
    await loop.idle()
    expect(await timesOf(t, job.id)).toHaveLength(2)
    expect(await t.ctx.db.select().from(cards)).toHaveLength(1)
    expect((await t.ctx.db.select().from(schedules))[0]?.fail_streak).toBe(2)
    expect(notified).toBe(1)
  } finally {
    await t.close()
  }
})

test('switching from annual to interval replaces the next date and rejects invalid cron syntax', async () => {
  const t = await testApp()
  try {
    const { id } = await project(t)
    const path = '/api/projects/' + String(id) + '/schedules'
    for (const cron of ['*/5/7 * * * *', '1-5-9 * * * *']) {
      expect((await t.call('POST', path, { name: 'test', command: 'true', cron })).status).toBe(422)
    }
    const job = await t.json<{ id: number }>('POST', path, {
      name: 'test',
      command: 'true',
      cron: '@yearly',
    })
    const row = await t.json<{ next_run_at: string }>('PATCH', '/api/schedules/' + String(job.id), {
      cron: null,
      interval_minutes: 5,
    })
    expect(Math.abs(Date.parse(row.next_run_at) - Date.now() - 300000)).toBeLessThan(5000)
  } finally {
    await t.close()
  }
})

test('followers read redacted live output and the final chunk', async () => {
  const t = await testApp({ worker: true })
  try {
    const p = await project(t)
    const job = await schedule(t, p.id, 'log', new Date(), 'echo begin; sleep 0.5; echo end')
    const loop = must(t.ctx.scheduler)
    await loop.tick()
    await Bun.sleep(150)
    const id = must((await timesOf(t, job.id))[0]).id
    expect(loop.jobTail(id)?.text).toContain('begin')
    await loop.idle()
    expect(loop.jobTail(id)?.text).toContain('end')
  } finally {
    await t.close()
  }
})

/** The schedule as the Cron jobs page lists it. */
const listed = async (t: TestApp, projectId: number) =>
  must(
    (
      await t.json<{ running_count: number; last_result: string | null }[]>(
        'GET',
        `/api/projects/${String(projectId)}/schedules`,
      )
    )[0],
  )

test('two runs beside each other: the list counts the one still going after the other has ended', async () => {
  const t = await testApp({ worker: true })
  const release = join(t.dataDir, 'release')
  try {
    const { id } = await project(t)
    // the first to start waits; the one after it ends at once
    const row = await job(t, id, {
      command: 'mkdir first 2>/dev/null || exit 0; while [ ! -f release ]; do sleep 0.05; done',
      overlap: 'parallel',
    })
    const loop = must(t.ctx.scheduler)
    await loop.start()
    while (!existsSync(join(t.dataDir, 'first'))) await Bun.sleep(20)
    expect((await listed(t, id)).running_count).toBe(1)

    await t.json('POST', `/api/schedules/${String(row.id)}/run-now`)
    await waitForRun(t, row.id)
    // its last result is the second run's: that alone took Stop off the page
    expect(await listed(t, id)).toMatchObject({ last_result: 'exit 0', running_count: 1 })
    expect((await t.call('POST', `/api/schedules/${String(row.id)}/stop`)).status).toBe(200)
    await loop.idle()
    expect((await listed(t, id)).running_count).toBe(0)
  } finally {
    await writeFile(release, '').catch(() => undefined)
    await t.close()
  }
})

test('a run keeps the name and the kind it had, whatever its schedule is changed to', async () => {
  const t = await testApp({ worker: true })
  try {
    const { id } = await project(t)
    const row = await job(t, id, { name: 'first', command: 'true' })
    const loop = must(t.ctx.scheduler)
    await loop.tick()
    await loop.idle()
    await t.json('PATCH', `/api/schedules/${String(row.id)}`, {
      name: 'second',
      command: null,
      url: 'https://example.com/health',
    })
    const history = await t.json<{ id: string; name: string; kind: string }[]>(
      'GET',
      `/api/executions?schedule_id=${String(row.id)}`,
    )
    expect(history.map((r) => [r.name, r.kind])).toEqual([['first', 'command']])
  } finally {
    await t.close()
  }
})

test('a change that sends the same times back does not move the next one', async () => {
  const t = await testApp()
  try {
    const { id } = await project(t)
    const due = new Date(Date.now() - 1000)
    const hourly = await job(t, id, { command: 'true', interval_minutes: 60, next_run_at: due })
    const patch = async (scheduleId: number, body: Record<string, unknown>) =>
      Date.parse(
        (
          await t.json<{ next_run_at: string }>(
            'PATCH',
            `/api/schedules/${String(scheduleId)}`,
            body,
          )
        ).next_run_at,
      )
    // Run now was asked, and the wizard sends every timing field with a change of kind
    const same = { cron: null, interval_minutes: 60, timezone: null, random_minutes: 0 }
    const toUrl = { ...same, command: null, url: 'https://example.com' }
    expect(await patch(hourly.id, toUrl)).toBe(due.getTime())
    // the minute picked in a random window stays picked too
    const picked = new Date(Date.now() + 3_600_000)
    const windowed = await job(t, id, {
      command: 'true',
      cron: '0 9 * * *',
      random_minutes: 240,
      next_run_at: picked,
    })
    expect(await patch(windowed.id, { cron: '0 9 * * *', random_minutes: 240 })).toBe(
      picked.getTime(),
    )
    // a time that is another one still moves it
    expect(await patch(hourly.id, { interval_minutes: 30 })).toBeGreaterThan(Date.now() + 1_000_000)
  } finally {
    await t.close()
  }
})

test('a run from before a change says nothing of the job as it is now', async () => {
  const t = await testApp({ worker: true })
  const release = join(t.dataDir, 'release')
  try {
    const { id } = await project(t)
    const row = await job(t, id, {
      name: 'old',
      command: 'touch began; while [ ! -f release ]; do sleep 0.05; done; exit 3',
      suspend_after_failures: 1,
    })
    const loop = must(t.ctx.scheduler)
    await loop.tick()
    while (!existsSync(join(t.dataDir, 'began'))) await Bun.sleep(20)
    await t.json('PATCH', `/api/schedules/${String(row.id)}`, { name: 'new', command: 'true' })
    await writeFile(release, '')
    await loop.idle()

    // the run is in the history as it ended; the new command is not suspended for it
    expect(must((await timesOf(t, row.id))[0])).toMatchObject({ status: 'failed', exit_code: 3 })
    const [after] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, row.id))
    expect(must(after)).toMatchObject({
      enabled: true,
      fail_streak: 0,
      last_card_id: null,
      last_result: 'exit 3',
    })
    expect(await t.ctx.db.select().from(cards)).toEqual([])
  } finally {
    await writeFile(release, '').catch(() => undefined)
    await t.close()
  }
})

/** Calls `then` the first time the worker reaches for `table` with `verb`, before it goes on. */
const onFirst = (t: TestApp, verb: 'insert' | 'from', table: unknown, then: () => void) => {
  let done = false
  const seen = (asked: unknown) => {
    if (done || asked !== table) return
    done = true
    then()
  }
  const watch = <T extends object>(target: T): T =>
    new Proxy(target, {
      get: (of, key) => {
        const value: unknown = Reflect.get(of, key)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          if (key === verb) seen(args[0])
          const result: unknown = Reflect.apply(value, of, args)
          return key === 'select' && typeof result === 'object' && result ? watch(result) : result
        }
      },
    })
  t.ctx.worker.db = watch<Db>(t.ctx.worker.db)
}

test('kammacron stopping between the claim of a command and its start: it does not run', async () => {
  // as its run is written down, before Stop can reach it; and as its environment is read, after
  for (const when of ['insert', 'from'] as const) {
    const t = await testApp({ worker: true })
    try {
      const { id } = await project(t)
      const row = await job(t, id, { command: 'touch started' })
      const loop = must(t.ctx.scheduler)
      let stopped: Promise<void> | undefined
      const stop = () => {
        stopped = loop.stop()
      }
      if (when === 'insert') onFirst(t, 'insert', scheduleRuns, stop)
      else
        onFirst(t, 'insert', scheduleRuns, () => {
          onFirst(t, 'from', settings, stop)
        })
      await loop.tick()
      await loop.idle()
      await must(stopped)
      // stop() waited for it, so its end is written down; and nothing is left to start later
      expect(must((await timesOf(t, row.id))[0])).toMatchObject({ status: 'stopped', attempts: 0 })
      await Bun.sleep(300)
      expect(existsSync(join(t.dataDir, 'started'))).toBe(false)
    } finally {
      await t.close()
    }
  }
})
