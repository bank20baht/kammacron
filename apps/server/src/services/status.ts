import { and, count, eq, isNotNull } from 'drizzle-orm'
import { Effect } from 'effect'

import type { AppContext } from '../context'
import type { Executor } from '../db'
import { cards, projects, runs, scheduleRuns, schedules, type QuotaSettings } from '../db/schema'
import { childEnv } from '../worker/env'
import { hasCli } from './agents'
import { countUnreadAlerts } from './alerts'
import { claudeLimits, codexLimits } from './limits'
import { runLabels } from './runs'
import { getSettings } from './settings'
import { dual } from '../effect/bridge'

export const statusService = {
  overview: (db: Executor, workerEnabled: boolean) =>
    Effect.gen(function* () {
      const settings = yield* Effect.promise(() => dual(getSettings(db)))
      const [review] = yield* Effect.promise(async () =>
        db
          .select({ n: count() })
          .from(cards)
          .where(and(eq(cards.status, 'review'), eq(cards.archived, false))),
      )
      const running = yield* Effect.promise(async () =>
        db
          .select({
            run_id: runs.id,
            card_id: runs.card_id,
            project_id: runs.project_id,
            status: runs.status,
            started_at: runs.started_at,
            ...runLabels,
          })
          .from(runs)
          .leftJoin(cards, eq(cards.id, runs.card_id))
          .leftJoin(schedules, eq(schedules.id, runs.schedule_id))
          .where(eq(runs.status, 'running')),
      )
      const paused = yield* Effect.promise(async () =>
        db
          .select({ id: projects.id, name: projects.name, reason: projects.paused_reason })
          .from(projects)
          .where(and(eq(projects.archived, false), isNotNull(projects.paused_reason))),
      )
      const unread = yield* countUnreadAlerts(db)
      return {
        worker_enabled: workerEnabled,
        jobs: yield* Effect.promise(async () =>
          db
            .select({
              id: scheduleRuns.id,
              schedule_id: schedules.id,
              name: schedules.name,
              project_id: schedules.project_id,
              started_at: scheduleRuns.started_at,
            })
            .from(scheduleRuns)
            .innerJoin(schedules, eq(schedules.id, scheduleRuns.schedule_id))
            .where(eq(scheduleRuns.status, 'running')),
        ),
        paused: settings.paused,
        running,
        review: review?.n ?? 0,
        paused_projects: paused,
        unread_alerts: unread,
      }
    }),
  limits: (ctx: Pick<AppContext, 'db' | 'worker'>) =>
    Effect.gen(function* () {
      const path = (yield* Effect.promise(() => dual(childEnv(ctx.worker))))['PATH'] ?? ''
      const settings = yield* Effect.promise(() => dual(getSettings(ctx.db)))
      const live = (hold: { until: number; reason: string } | null) =>
        hold && hold.until > Date.now() ? hold : null
      const quota: QuotaSettings = settings.quota ?? {}
      return {
        /** The weekly pace the person set, for the marker on each weekly window. */
        quota,
        /** While Claude's steps wait (signed out, a spent window): until when, and why. */
        claude_hold: live(ctx.worker.claude.hold),
        /** While Codex's runs wait (signed out, a spent window): until when, and why. */
        codex_hold: live(ctx.worker.codex.hold),
        claude: hasCli(ctx.worker.claudeBin, path)
          ? yield* Effect.promise(() => dual(claudeLimits(ctx.db)))
          : null,
        codex: hasCli(ctx.worker.codexBin, path)
          ? yield* Effect.promise(() => dual(codexLimits()))
          : null,
      }
    }),
}
