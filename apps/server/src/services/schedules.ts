import { eq } from 'drizzle-orm'
import { Effect } from 'effect'

import type { AppContext } from '../context'
import { firstRow, type Executor } from '../db'
import { schedules } from '../db/schema'
import { childEnv } from '../worker/env'
import { CLAUDE_MODELS, claudeAgents, codexModels, hasCli } from './agents'
import { nextCron } from './cron'
import { invalid, notFound } from './errors'
import { projectService, type Project } from './projects'
import { removeSchedule } from './retention'

type NewSchedule = Omit<typeof schedules.$inferInsert, 'project_id'>

type ScheduleShape = {
  command?: string | null | undefined
  playbook?: string | null | undefined
  agent?: string | null | undefined
  prompt?: string | null | undefined
  claude_agent?: string | null | undefined
  cron?: string | null | undefined
}

/**
 * A schedule runs exactly one of a command, a playbook of its project or an agent (with a
 * prompt), Claude perhaps as one of the project's Claude Code agents; its cron expression, when it
 * has one, must name a time that comes.
 */
const checkSchedule = (project: Project, s: ScheduleShape) =>
  Effect.gen(function* () {
    if ([s.command, s.playbook, s.agent].filter(Boolean).length !== 1)
      return yield* invalid(
        'BAD_SCHEDULE',
        'a schedule runs exactly one of a command, a playbook or an agent',
      )
    if (s.playbook && !project.playbooks.some((p) => p.name === s.playbook))
      return yield* invalid('BAD_SCHEDULE', `${project.name} has no playbook "${s.playbook}"`)
    if (s.agent && !s.prompt?.trim())
      return yield* invalid('BAD_SCHEDULE', 'an agent schedule needs a prompt')
    if (s.claude_agent) {
      if (s.agent !== 'claude')
        return yield* invalid('BAD_SCHEDULE', 'only a Claude cron job runs as a Claude Code agent')
      const agents = yield* Effect.promise(() => claudeAgents(project.repo_path))
      if (!agents.some((a) => a.name === s.claude_agent))
        return yield* invalid(
          'BAD_SCHEDULE',
          `${project.name} has no Claude Code agent "${s.claude_agent}"`,
        )
    }
    if (s.cron && nextCron(s.cron) === null)
      return yield* invalid('BAD_CRON', `"${s.cron}" never comes (no such day)`)
  })

/** A new or changed schedule runs next at its own next time. */
const firstRun = (s: { cron?: string | null | undefined }) =>
  s.cron ? { next_run_at: nextCron(s.cron) } : {}

const getSchedule = (db: Executor, id: number) =>
  Effect.gen(function* () {
    const [row] = yield* Effect.promise(async () =>
      db.select().from(schedules).where(eq(schedules.id, id)),
    )
    if (!row) return yield* notFound('schedule', id)
    return row
  })

export const scheduleService = {
  agents: (ctx: Pick<AppContext, 'db' | 'worker'>, id: number) =>
    Effect.gen(function* () {
      const project = yield* projectService.get(ctx.db, id)
      const path = (yield* Effect.promise(() => childEnv(ctx.worker)))['PATH'] ?? ''
      const claude = hasCli(ctx.worker.claudeBin, path)
      const codex = hasCli(ctx.worker.codexBin, path)
      return {
        claude: claude
          ? {
              agents: (yield* Effect.promise(() => claudeAgents(project.repo_path))).map(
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
        codex: codex ? { models: yield* Effect.promise(() => codexModels()) } : null,
      }
    }),

  list: (db: Executor, projectId: number) =>
    Effect.promise(async () =>
      db.select().from(schedules).where(eq(schedules.project_id, projectId)),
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
          .set({ ...patch, ...('cron' in patch ? firstRun(patch) : {}) })
          .where(eq(schedules.id, id))
          .returning(),
      )
      if (!row) return yield* notFound('schedule', id)
      return row
    }),

  remove: (db: Executor, id: number) =>
    Effect.gen(function* () {
      const gone = yield* Effect.promise(() => removeSchedule(db, id))
      if (!gone) return yield* notFound('schedule', id)
      return gone
    }),
}
