import { expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { scheduleRuns, schedules } from '../src/db/schema'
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

test('a job added while its project is busy runs as soon as the active round completes', async () => {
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
    await scheduler.tick()
    const [waiting] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, second.id))
    expect(must(waiting).last_run_at).toBeNull()

    await writeFile(release, '')
    await waitForRun(t, second.id)
    const [finished] = await t.ctx.db.select().from(schedules).where(eq(schedules.id, first.id))
    expect(must(finished).last_exit_code).toBe(0)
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
    }>('GET', `/api/calendar?from=${from}&to=${to}`)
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
    await t.ctx.db.insert(scheduleRuns).values({ schedule_id: row.id, project_id: id })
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
