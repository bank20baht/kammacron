import { asc, desc, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import type { AppContext } from '../context'
import { firstRow, type Executor } from '../db'
import { scheduleRuns, schedules } from '../db/schema'
import { childEnv } from '../worker/env'
import { CLAUDE_MODELS, claudeAgents, codexModels, hasCli } from './agents'
import { firstScheduleRun, knownTimezone, nextCron } from './cron'
import { conflict, invalid, notFound } from './errors'
import { projectService, type Project } from './projects'
import { getSettings } from './settings'
import { removeSchedule } from './retention'
import { dual } from '../effect/bridge'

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
export const checkSchedule = (project: Project, s: ScheduleShape) =>
  Effect.gen(function* () {
    const shape = shapeProblem(s)
    if (shape) return yield* shape
    if (s.playbook && !project.playbooks.some((p) => p.name === s.playbook))
      return yield* invalid('BAD_SCHEDULE', `${project.name} has no playbook "${s.playbook}"`)
    if (s.agent && !s.prompt?.trim())
      return yield* invalid('BAD_SCHEDULE', 'an agent schedule needs a prompt')
    if (s.claude_agent) {
      if (s.agent !== 'claude')
        return yield* invalid('BAD_SCHEDULE', 'only a Claude cron job runs as a Claude Code agent')
      const agents = yield* Effect.promise(() => dual(claudeAgents(project.repo_path)))
      if (!agents.some((a) => a.name === s.claude_agent))
        return yield* invalid(
          'BAD_SCHEDULE',
          `${project.name} has no Claude Code agent "${s.claude_agent}"`,
        )
    }
    if (s.cron && nextCron(s.cron, new Date(), s.timezone ?? null) === null)
      return yield* invalid('BAD_CRON', `"${s.cron}" never comes (no such day)`)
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
 * The next time of a changed schedule: read again when its time, zone or window is another, and
 * when it is turned on after a time it was off for went by. That one is not caught up: a deploy at
 * 19:00 turned on in the morning waits for 19:00.
 */
const nextAfterChange = (
  current: typeof schedules.$inferSelect,
  patch: Partial<NewSchedule>,
): { next_run_at?: Date | null } => {
  const turnedOn = patch.enabled === true && !current.enabled
  const wentBy = current.next_run_at !== null && current.next_run_at <= new Date()
  if (!TIMING.some((key) => key in patch) && !(turnedOn && wentBy)) return {}
  const cron = patch.cron === undefined ? current.cron : patch.cron
  if (cron) return firstRun({ ...current, ...patch, cron })
  const minutes = patch.interval_minutes ?? current.interval_minutes
  return { next_run_at: new Date(Date.now() + minutes * 60_000) }
}

const getSchedule = (db: Executor, id: number) =>
  Effect.gen(function* () {
    const [row] = yield* Effect.promise(async () =>
      db.select().from(schedules).where(eq(schedules.id, id)),
    )
    if (!row) return yield* notFound('schedule', id)
    return row
  })

export const scheduleService = {
  get: getSchedule,
  agents: (ctx: Pick<AppContext, 'db' | 'worker'>, id: number) =>
    Effect.gen(function* () {
      const project = yield* projectService.get(ctx.db, id)
      const path = (yield* Effect.promise(() => dual(childEnv(ctx.worker))))['PATH'] ?? ''
      const claude = hasCli(ctx.worker.claudeBin, path)
      const codex = hasCli(ctx.worker.codexBin, path)
      return {
        claude: claude
          ? {
              agents: (yield* Effect.promise(() => dual(claudeAgents(project.repo_path)))).map(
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
        codex: codex ? { models: yield* Effect.promise(() => dual(codexModels())) } : null,
      }
    }),

  list: (db: Executor, projectId: number) =>
    Effect.promise(async () =>
      db
        .select()
        .from(schedules)
        .where(eq(schedules.project_id, projectId))
        // the order they were added in: a job that just ran does not jump in the list
        .orderBy(asc(schedules.id)),
    ),

  create: (db: Executor, projectId: number, input: NewSchedule) =>
    Effect.gen(function* () {
      yield* checkSchedule(yield* projectService.get(db, projectId), input)
      return firstRow(
        yield* Effect.promise(async () =>
          db
            .insert(schedules)
            .values({
              ...input,
              ...firstRun(input),
              card_tags: input.card_tags ?? [],
              project_id: projectId,
            })
            .returning(),
        ),
      )
    }),

  update: (db: Executor, id: number, patch: Partial<NewSchedule>) =>
    Effect.gen(function* () {
      const current = yield* getSchedule(db, id)
      yield* checkSchedule(yield* projectService.get(db, current.project_id), {
        ...current,
        ...patch,
      })
      const [row] = yield* Effect.promise(async () =>
        db
          .update(schedules)
          .set({
            ...patch,
            ...nextAfterChange(current, patch),
          })
          .where(eq(schedules.id, id))
          .returning(),
      )
      if (!row) return yield* notFound('schedule', id)
      return row
    }),

  /** The times a command or URL job ran, newest first, each with what it printed. */
  runs: (db: Executor, id: number, limit = 50) =>
    Effect.gen(function* () {
      yield* getSchedule(db, id)
      return yield* Effect.promise(async () =>
        db
          .select()
          .from(scheduleRuns)
          .where(eq(scheduleRuns.schedule_id, id))
          .orderBy(desc(scheduleRuns.started_at), desc(scheduleRuns.id))
          .limit(limit),
      )
    }),

  /** Run now: its next time is this instant, and the scheduler (woken by the change) takes it. */
  runNow: (ctx: Pick<AppContext, 'db' | 'scheduler'>, id: number) =>
    Effect.gen(function* () {
      const row = yield* getSchedule(ctx.db, id)
      if (!ctx.scheduler)
        return yield* conflict('NO_WORKER', 'the worker is not running in this process')
      if (!row.enabled) return yield* conflict('SCHEDULE_OFF', 'turn the cron job on first')
      const project = yield* projectService.get(ctx.db, row.project_id)
      const settings = yield* Effect.promise(() => dual(getSettings(ctx.db)))
      if (settings.paused || project.archived || project.paused_reason)
        return yield* conflict('PAUSED', 'Resume the worker and project first')
      // a card to open and a URL to check need no directory
      if (!project.repo_path && !row.create_card && !row.url)
        return yield* conflict('NO_REPO', 'Set a project directory first')
      yield* Effect.promise(async () =>
        ctx.db.update(schedules).set({ next_run_at: new Date() }).where(eq(schedules.id, id)),
      )
      return { ok: true as const }
    }),

  /** Stop a command or URL check that is going now. */
  stop: (ctx: Pick<AppContext, 'db' | 'scheduler'>, id: number) =>
    Effect.gen(function* () {
      yield* getSchedule(ctx.db, id)
      if (!ctx.scheduler?.stopSchedule(id))
        return yield* conflict('NOT_RUNNING', `schedule ${String(id)} is not running`)
      return { ok: true as const }
    }),

  remove: (db: Executor, id: number) =>
    Effect.gen(function* () {
      const gone = yield* Effect.promise(() => dual(removeSchedule(db, id)))
      if (!gone) return yield* notFound('schedule', id)
      return gone
    }),
}
