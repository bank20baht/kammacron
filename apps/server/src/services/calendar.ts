import type { DbError } from '../effect/errors'
import { tryDb, trySync } from '../effect/run'
import { and, asc, desc, eq, gte, lt, lte, ne, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import type { Db } from '../db'
import { cards, projects, runs, scheduleRuns, schedules } from '../db/schema'
import { CalendarRangeError } from './calendar-errors'
import { cronTimes } from './cron'
import { getSettings } from './settings'

/** How often the housekeeping runs, from the process start. */
export const HOUSEKEEPING_MINUTES = 24 * 60

/** What the worker loop says of itself; null where it does not run. */
type LoopStatus = { housekeeping_at: string | null; housekeeping_error?: string | null } | null

/** What runs on its own: a project's worker round, a project's schedule, the daily housekeeping. */
type CronKind = 'worker' | 'schedule' | 'housekeeping'

type CronJob = {
  /** `worker:<project>`, `schedule:<id>`, `housekeeping`. */
  key: string
  kind: CronKind
  name: string
  project_id: number | null
  project_name: string | null
  project_slug: string | null
  /** What a schedule runs: its command, `playbook <name>`, or `claude: <prompt>`; null for the others. */
  command: string | null
  every_minutes: number
  /** A schedule's cron expression; null when it runs every `every_minutes`. */
  cron: string | null
  /**
   * With a cron expression: the times it runs in the range asked for (the interval says nothing).
   * Of a random time, the next one is the minute picked; the ones after are when each window opens.
   */
  times: string[] | null
  /** A schedule's random time: how long the window each cron time opens is, in minutes; 0: none. */
  random_minutes: number
  /** When it runs next; null when it is off or the time is not known yet. */
  next_at: string | null
  last_at: string | null
  /** `no cards`, `ran 2 cards`, `exit 1`… */
  last_result: string | null
  /** Why it does not run now (`worker off`, `paused: rate limit`); null when it runs. */
  off: string | null
}

type ProjectRow = typeof projects.$inferSelect

const iso = (d: Date | null) => d?.toISOString() ?? null

/** Why a project's round does not run now, or null. */
const projectOff = (project: ProjectRow, allPaused: boolean, hasWorker: boolean): string | null => {
  if (!hasWorker) return 'worker not running in this process'
  if (allPaused) return 'all work paused'
  if (project.archived) return 'project archived'
  if (!project.worker_enabled) return 'worker off'
  if (project.paused_reason) return `paused: ${project.paused_reason}`
  if (!project.repo_path) return 'no repo path'
  return null
}

type ScheduleRow = typeof schedules.$inferSelect

const workerJob = (p: ProjectRow, off: string | null): CronJob => ({
  key: `worker:${String(p.id)}`,
  kind: 'worker',
  name: 'Worker round',
  project_id: p.id,
  project_name: p.name,
  project_slug: p.slug,
  command: null,
  every_minutes: p.interval_minutes,
  cron: null,
  times: null,
  random_minutes: 0,
  next_at: off ? null : (iso(p.next_run_at) ?? new Date().toISOString()),
  last_at: iso(p.last_checked_at),
  last_result: p.last_check_result,
  off,
})

/** What a schedule runs, in a line. */
const whatRuns = (s: ScheduleRow) => {
  if (s.create_card) return 'card ' + s.create_card.title
  if (s.agent) return `${s.agent}: ${(s.prompt ?? '').trim().split('\n')[0]?.slice(0, 120) ?? ''}`
  if (s.url) return `GET ${s.url}`
  return s.command ?? `playbook ${s.playbook ?? ''}`
}

/** The range the calendar asks about. */
type Range = { from: Date; to: Date }

/**
 * A cron schedule's times ahead in the range. A random time's next run is the minute already
 * picked, which the expression does not name: it goes first, then each window after it.
 */
const timesAhead = (s: ScheduleRow, cron: string, range: Range): Date[] => {
  const from = new Date(Math.max(range.from.getTime(), Date.now()))
  const after = (at: Date) => cronTimes(cron, at, range.to, undefined, undefined, s.timezone)
  const picked = s.random_minutes > 0 ? s.next_run_at : null
  if (!picked || picked < from) return after(from)
  return picked < range.to ? [picked, ...after(new Date(picked.getTime() + 60_000))] : []
}

const scheduleJob = (
  s: ScheduleRow,
  p: ProjectRow,
  off: string | null,
  range: Range | null,
): CronJob => ({
  key: `schedule:${String(s.id)}`,
  kind: 'schedule',
  name: s.name,
  project_id: p.id,
  project_name: p.name,
  project_slug: p.slug,
  command: whatRuns(s),
  every_minutes: s.interval_minutes,
  cron: s.cron,
  times: s.cron && range && !off ? timesAhead(s, s.cron, range).map((d) => d.toISOString()) : null,
  random_minutes: s.random_minutes,
  next_at: off ? null : (iso(s.next_run_at) ?? new Date().toISOString()),
  last_at: iso(s.last_run_at),
  last_result:
    s.last_result ?? (s.last_exit_code === null ? null : `exit ${String(s.last_exit_code)}`),
  off,
})

const housekeepingJob = (status: LoopStatus): CronJob => {
  const last = status?.housekeeping_at ? new Date(status.housekeeping_at) : null
  return {
    key: 'housekeeping',
    kind: 'housekeeping',
    name: 'Housekeeping',
    project_id: null,
    project_name: null,
    project_slug: null,
    command: null,
    every_minutes: HOUSEKEEPING_MINUTES,
    cron: null,
    times: null,
    random_minutes: 0,
    next_at: last ? new Date(last.getTime() + HOUSEKEEPING_MINUTES * 60_000).toISOString() : null,
    last_at: iso(last),
    last_result: !last
      ? null
      : status?.housekeeping_error
        ? `failed: ${status.housekeeping_error}`
        : 'data past its retention (Settings → Data) and orphan files removed',
    off: status === null ? 'worker not running in this process' : null,
  }
}

/**
 * Why a project's schedules do not run now, or null: they need no worker switch, only a directory
 * (and not even that for one that opens a card or checks a URL).
 */
const schedulesOff = (
  project: ProjectRow,
  allPaused: boolean,
  hasWorker: boolean,
  needsDir: boolean,
) => {
  if (!hasWorker) return 'worker not running in this process'
  if (allPaused) return 'all work paused'
  if (project.paused_reason) return `paused: ${project.paused_reason}`
  if (needsDir && !project.repo_path) return 'no repo path'
  return null
}

/**
 * Every job that runs on a timer, with its interval (or cron expression) and its next and last
 * time; with a range, the times each cron schedule runs in it.
 */
const listCronJobs = Effect.fn('calendar.listCronJobs')(function* (
  db: Db,
  status: LoopStatus,
  range?: Range,
) {
  const settings = yield* getSettings(db)
  const live = (yield* tryDb('calendar.projects', () =>
    db.select().from(projects).orderBy(asc(projects.id)),
  )).filter((p) => !p.archived)
  const byId = new Map(live.map((p) => [p.id, p]))
  const offOf = (p: ProjectRow) => projectOff(p, settings.paused, status !== null)
  const rows = yield* tryDb('calendar.schedules', () =>
    db.select().from(schedules).orderBy(asc(schedules.id)),
  )
  // a job's times in the range are read from its cron expression, which refuses one it cannot read
  const scheduleJobs = yield* trySync(() =>
    rows.flatMap((s) => {
      const p = byId.get(s.project_id)
      if (!p) return []
      const off = s.enabled
        ? schedulesOff(p, settings.paused, status !== null, !s.create_card && !s.url)
        : 'schedule off'
      return [scheduleJob(s, p, off, range ?? null)]
    }),
  )
  return [...live.map((p) => workerJob(p, offOf(p))), ...scheduleJobs, housekeepingJob(status)]
})

/** The most runs of a range the calendar is sent. */
const MAX_RUNS = 1000

/**
 * The runs that started between two instants (from included, to excluded), oldest first. Past
 * `MAX_RUNS` the newest are the ones kept, and `truncated` says so: the days nearest today are the
 * ones looked at, and a range cut at its old end must not read as "nothing ran lately".
 */
const runsBetween = Effect.fn('calendar.runsBetween')(function* (db: Db, from: Date, to: Date) {
  const newest = yield* tryDb('calendar.runs', () =>
    db
      .select({
        id: runs.id,
        card_id: runs.card_id,
        card_title: cards.title,
        schedule_name: schedules.name,
        project_id: runs.project_id,
        status: runs.status,
        started_at: runs.started_at,
        ended_at: runs.ended_at,
      })
      .from(runs)
      .leftJoin(cards, eq(cards.id, runs.card_id))
      .leftJoin(schedules, eq(schedules.id, runs.schedule_id))
      .where(and(gte(runs.started_at, from), lt(runs.started_at, to)))
      .orderBy(desc(runs.started_at), desc(runs.id))
      .limit(MAX_RUNS + 1),
  )
  return { runs: newest.slice(0, MAX_RUNS).reverse(), truncated: newest.length > MAX_RUNS }
})

/** A schedule's day with more runs than this is one line in the calendar, not a mark each. */
const FEW_RUNS = 6

/** Which day of the range a time falls on: whole days since `from` (the viewer's local midnight). */
const dayOf = (from: Date) =>
  // whole seconds and milliseconds as written, not a division: a time on the stroke of a day stays in it
  sql<number>`floor((extract(epoch from ${scheduleRuns.started_at}) - ${sql.raw((from.getTime() / 1000).toFixed(3))}) / 86400)::int`
/** Times that ran: one skipped because the last was still going is in the job's history only. */
const ranBetween = (from: Date, to: Date) =>
  and(
    gte(scheduleRuns.started_at, from),
    lt(scheduleRuns.started_at, to),
    ne(scheduleRuns.status, 'skipped'),
  )

/**
 * The days command and URL jobs ran on, counted in the database: a job every minute is 43,000
 * times a month, which the page neither needs nor should be sent. `day_start` is `from` plus whole
 * days.
 */
const commandDaysBetween = Effect.fn('calendar.commandDaysBetween')(function* (
  db: Db,
  from: Date,
  to: Date,
) {
  const day = dayOf(from)
  const rows = yield* tryDb('calendar.commandDays', () =>
    db
      .select({
        schedule_id: scheduleRuns.schedule_id,
        project_id: scheduleRuns.project_id,
        day,
        count: sql<number>`count(*)::int`,
        failed: sql<number>`count(*) filter (where ${scheduleRuns.status} in ('failed', 'timed_out'))::int`,
      })
      .from(scheduleRuns)
      .where(ranBetween(from, to))
      .groupBy(scheduleRuns.schedule_id, scheduleRuns.project_id, sql`3`)
      .orderBy(sql`3`, scheduleRuns.schedule_id),
  )
  return rows.map(({ day: index, ...row }) => ({
    ...row,
    day_start: new Date(from.getTime() + index * 86_400_000).toISOString(),
  }))
})

/** Each time of the quiet days (a schedule's day of at most `FEW_RUNS` times), oldest first. */
const commandRunsBetween = Effect.fn('calendar.commandRunsBetween')((
  db: Db,
  from: Date,
  to: Date,
) => {
  const numbered = db
    .select({
      id: scheduleRuns.id,
      schedule_id: scheduleRuns.schedule_id,
      project_id: scheduleRuns.project_id,
      status: scheduleRuns.status,
      started_at: scheduleRuns.started_at,
      ended_at: scheduleRuns.ended_at,
      exit_code: scheduleRuns.exit_code,
      in_day:
        sql<number>`count(*) over (partition by ${scheduleRuns.schedule_id}, ${dayOf(from)})`.as(
          'in_day',
        ),
    })
    .from(scheduleRuns)
    .where(ranBetween(from, to))
    .as('numbered')
  return tryDb('calendar.commandRuns', () =>
    db
      .select({
        id: numbered.id,
        schedule_id: numbered.schedule_id,
        project_id: numbered.project_id,
        status: numbered.status,
        started_at: numbered.started_at,
        ended_at: numbered.ended_at,
        exit_code: numbered.exit_code,
      })
      .from(numbered)
      .where(lte(numbered.in_day, FEW_RUNS))
      .orderBy(asc(numbered.started_at)),
  )
})

const MAX_RANGE_MS = 62 * 86_400_000

/** The calendar of a range: every job on a timer with its times in it, and what ran in it. */
export const readCalendar = Effect.fn('calendar.readCalendar')(function* (
  db: Db,
  loopStatus: () => Effect.Effect<LoopStatus, DbError>,
  query: { from: string; to: string },
) {
  const from = new Date(query.from)
  const to = new Date(query.to)
  if (!(from < to) || to.getTime() - from.getTime() > MAX_RANGE_MS) {
    return yield* new CalendarRangeError({
      code: 'BAD_RANGE',
      message: 'from must come before to, at most 62 days apart',
    })
  }

  const loop = yield* loopStatus()
  const jobs = yield* listCronJobs(db, loop, { from, to })
  const history = yield* runsBetween(db, from, to)
  const days = yield* commandDaysBetween(db, from, to)
  const commands = yield* commandRunsBetween(db, from, to)
  return {
    jobs,
    runs: history.runs,
    // more ran in the range than are listed: the oldest are the ones left out
    runs_truncated: history.truncated,
    command_days: days,
    command_runs: commands,
  }
})
