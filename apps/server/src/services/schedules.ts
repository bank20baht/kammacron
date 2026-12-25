import { tryDb, trySync } from '../effect/run'
import { asc, count, desc, eq, getTableColumns, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import type { AppContext } from '../context'
import { firstRow, type Executor } from '../db'
import { scheduleRuns, schedules } from '../db/schema'
import { childEnv } from '../worker/env'
import { CLAUDE_MODELS, claudeAgents, codexModels, hasCli } from './agents'
import { firstScheduleRun, knownTimezone, nextCron } from './cron'
import { conflict, invalid, notFound } from './errors'
import { getProject, type Project } from './projects'
import { getSettings } from './settings'
import { removeSchedule } from './retention'

type NewSchedule = Omit<typeof schedules.$inferInsert, 'project_id'>

type ScheduleShape = {
  ssh_host?: string | null | undefined
  docker_image?: string | null | undefined
  create_card?: unknown
  command?: string | null | undefined
  playbook?: string | null | undefined
  agent?: string | null | undefined
  fallback_agent?: string | null | undefined
  leftover?: unknown
  prompt?: string | null | undefined
  claude_agent?: string | null | undefined
  cron?: string | null | undefined
  url?: string | null | undefined
  timezone?: string | null | undefined
  random_minutes?: number | undefined
}

/** A URL a job may fetch: http or https, nothing else. */
const fetchable = (url: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

/** What is wrong with a schedule as written, whatever its project: what it runs, its URL, its zone. */
export const shapeProblem = (s: ScheduleShape) => {
  if ([s.command, s.playbook, s.agent, s.url, s.create_card].filter(Boolean).length !== 1)
    return invalid(
      'BAD_SCHEDULE',
      'a schedule runs exactly one of a command, a URL, a playbook, a card or an agent',
    )
  if ((s.ssh_host || s.docker_image) && (!s.command || (s.ssh_host && s.docker_image)))
    return invalid('BAD_SCHEDULE', 'Choose one execution host for a command')
  if (s.url && !fetchable(s.url))
    return invalid('BAD_SCHEDULE', `"${s.url}" is not an http or https URL`)
  if (s.leftover && !s.agent)
    return invalid('BAD_SCHEDULE', 'only an agent job waits for usage that would go unused')
  if (s.fallback_agent && (!s.agent || s.fallback_agent === s.agent))
    return invalid('BAD_SCHEDULE', 'the agent to fall back on is the other agent of an agent job')
  if (s.timezone && !knownTimezone(s.timezone))
    return invalid('BAD_TIMEZONE', `"${s.timezone}" is not a time zone (try Asia/Bangkok)`)
  if ((s.random_minutes ?? 0) > 0 && !s.cron)
    return invalid(
      'BAD_SCHEDULE',
      'a random time needs a cron expression: each of its times opens the window',
    )
  return null
}

/**
 * A schedule runs exactly one of a command, a URL check, a playbook of its project or an agent (with a
 * prompt), Claude perhaps as one of the project's Claude Code agents; its cron expression, when it
 * has one, must name a time that comes.
 */
export const checkSchedule = Effect.fn('schedules.checkSchedule')(function* (
  project: Project,
  s: ScheduleShape,
) {
  const shape = shapeProblem(s)
  if (shape) return yield* shape
  if (s.playbook && !project.playbooks.some((p) => p.name === s.playbook))
    return yield* invalid('BAD_SCHEDULE', `${project.name} has no playbook "${s.playbook}"`)
  if (s.agent && !s.prompt?.trim())
    return yield* invalid('BAD_SCHEDULE', 'an agent schedule needs a prompt')
  if (s.claude_agent) {
    if (s.agent !== 'claude')
      return yield* invalid('BAD_SCHEDULE', 'only a Claude cron job runs as a Claude Code agent')
    const agents = yield* claudeAgents(project.repo_path)
    if (!agents.some((a) => a.name === s.claude_agent))
      return yield* invalid(
        'BAD_SCHEDULE',
        `${project.name} has no Claude Code agent "${s.claude_agent}"`,
      )
  }
  const cron = s.cron
  if (cron && (yield* trySync(() => nextCron(cron, new Date(), s.timezone ?? null))) === null)
    return yield* invalid('BAD_CRON', `"${cron}" never comes (no such day)`)
})

/** A new or changed schedule runs next at its own next time. */
const firstRun = (s: ScheduleShape & { last_run_at?: Date | null | undefined }) =>
  s.cron
    ? {
        next_run_at: firstScheduleRun({
          cron: s.cron,
          interval_minutes: 0,
          timezone: s.timezone ?? null,
          random_minutes: s.random_minutes ?? 0,
          last_run_at: s.last_run_at ?? null,
        }),
      }
    : {}

const TIMING = ['interval_minutes', 'cron', 'timezone', 'random_minutes'] as const

/**
 * The next time of a changed schedule: read again when its time, zone or window is another (not
 * when the same one is sent back: a Run now still waiting would move to the next interval), and
 * when it is turned on after a time it was off for went by. That one is not caught up: a deploy at
 * 19:00 turned on in the morning waits for 19:00.
 */
const nextAfterChange = (
  current: typeof schedules.$inferSelect,
  patch: Partial<NewSchedule>,
): { next_run_at?: Date | null } => {
  const turnedOn = patch.enabled === true && !current.enabled
  const wentBy = current.next_run_at !== null && current.next_run_at <= new Date()
  const retimed = TIMING.some((key) => patch[key] !== undefined && patch[key] !== current[key])
  if (!retimed && !(turnedOn && wentBy)) return {}
  const cron = patch.cron === undefined ? current.cron : patch.cron
  if (cron) return firstRun({ ...current, ...patch, cron })
  const minutes = patch.interval_minutes ?? current.interval_minutes
  return { next_run_at: new Date(Date.now() + minutes * 60_000) }
}

export const getSchedule = Effect.fn('schedules.getSchedule')(function* (db: Executor, id: number) {
  const [row] = yield* tryDb('schedules.byId', () =>
    db.select().from(schedules).where(eq(schedules.id, id)),
  )
  if (!row) return yield* notFound('schedule', id)
  return row
})

/** What a project's cron job can run on this machine: each agent it has, with its models. */
export const listAgentOptions = Effect.fn('schedules.listAgentOptions')(function* (
  ctx: Pick<AppContext, 'db' | 'worker'>,
  id: number,
) {
  const project = yield* getProject(ctx.db, id)
  const path = (yield* childEnv(ctx.worker))['PATH'] ?? ''
  const claude = hasCli(ctx.worker.claudeBin, path)
  const codex = hasCli(ctx.worker.codexBin, path)
  return {
    claude: claude
      ? {
          agents: (yield* claudeAgents(project.repo_path)).map(
            ({ name, description, source, model, tools }) => ({
              name,
              description,
              source,
              model,
              tools,
            }),
          ),
          models: CLAUDE_MODELS,
        }
      : null,
    codex: codex ? { models: yield* codexModels() } : null,
  }
})

/**
 * A project's schedules, each with how many of its commands or URL checks are going now. That is
 * counted from the runs: `last_result` is how the last one to end did, and with `overlap: parallel`
 * another may still be going.
 */
export const listSchedules = Effect.fn('schedules.listSchedules')((
  db: Executor,
  projectId: number,
) => {
  const running = db
    .select({ schedule_id: scheduleRuns.schedule_id, n: count().as('n') })
    .from(scheduleRuns)
    .where(eq(scheduleRuns.status, 'running'))
    .groupBy(scheduleRuns.schedule_id)
    .as('running')
  return tryDb('schedules.list', () =>
    db
      .select({
        ...getTableColumns(schedules),
        running_count: sql<number>`coalesce(${running.n}, 0)::int`,
      })
      .from(schedules)
      .leftJoin(running, eq(running.schedule_id, schedules.id))
      .where(eq(schedules.project_id, projectId))
      // the order they were added in: a job that just ran does not jump in the list
      .orderBy(asc(schedules.id)),
  )
})

export const createSchedule = Effect.fn('schedules.createSchedule')(function* (
  db: Executor,
  projectId: number,
  input: NewSchedule,
) {
  yield* checkSchedule(yield* getProject(db, projectId), input)
  const first = yield* trySync(() => firstRun(input))
  return firstRow(
    yield* tryDb('schedules.insert', () =>
      db
        .insert(schedules)
        .values({
          ...input,
          ...first,
          card_tags: input.card_tags ?? [],
          project_id: projectId,
        })
        .returning(),
    ),
  )
})

export const updateSchedule = Effect.fn('schedules.updateSchedule')(function* (
  db: Executor,
  id: number,
  patch: Partial<NewSchedule>,
) {
  const current = yield* getSchedule(db, id)
  yield* checkSchedule(yield* getProject(db, current.project_id), {
    ...current,
    ...patch,
  })
  const next = yield* trySync(() => nextAfterChange(current, patch))
  const [row] = yield* tryDb('schedules.update', () =>
    db
      .update(schedules)
      .set({
        ...patch,
        ...next,
      })
      .where(eq(schedules.id, id))
      .returning(),
  )
  if (!row) return yield* notFound('schedule', id)
  return row
})

/** The times a command or URL job ran, newest first, each with what it printed. */
export const listScheduleRuns = Effect.fn('schedules.listScheduleRuns')(function* (
  db: Executor,
  id: number,
  /** At most this many; 50 when omitted. */
  limit?: number,
) {
  yield* getSchedule(db, id)
  return yield* tryDb('schedules.runs', () =>
    db
      .select()
      .from(scheduleRuns)
      .where(eq(scheduleRuns.schedule_id, id))
      .orderBy(desc(scheduleRuns.started_at), desc(scheduleRuns.id))
      .limit(limit ?? 50),
  )
})

/** Run now: its next time is this instant, and the scheduler (woken by the change) takes it. */
export const runScheduleNow = Effect.fn('schedules.runScheduleNow')(function* (
  ctx: Pick<AppContext, 'db' | 'scheduler'>,
  id: number,
) {
  const row = yield* getSchedule(ctx.db, id)
  if (!ctx.scheduler)
    return yield* conflict('NO_WORKER', 'the worker is not running in this process')
  if (!row.enabled) return yield* conflict('SCHEDULE_OFF', 'turn the cron job on first')
  const project = yield* getProject(ctx.db, row.project_id)
  const settings = yield* getSettings(ctx.db)
  if (settings.paused || project.archived || project.paused_reason)
    return yield* conflict('PAUSED', 'Resume the worker and project first')
  // a card to open and a URL to check need no directory
  if (!project.repo_path && !row.create_card && !row.url)
    return yield* conflict('NO_REPO', 'Set a project directory first')
  yield* tryDb('schedules.runNow', () =>
    ctx.db.update(schedules).set({ next_run_at: new Date() }).where(eq(schedules.id, id)),
  )
  return { ok: true as const }
})

/** Stop a command or URL check that is going now. */
export const stopSchedule = Effect.fn('schedules.stopSchedule')(function* (
  ctx: Pick<AppContext, 'db' | 'scheduler'>,
  id: number,
) {
  yield* getSchedule(ctx.db, id)
  if (!ctx.scheduler?.stopSchedule(id))
    return yield* conflict('NOT_RUNNING', `schedule ${String(id)} is not running`)
  return { ok: true as const }
})

export const deleteSchedule = Effect.fn('schedules.deleteSchedule')(function* (
  db: Executor,
  id: number,
) {
  const gone = yield* removeSchedule(db, id)
  if (!gone) return yield* notFound('schedule', id)
  return gone
})
