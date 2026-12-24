import { tryDb } from '../effect/run'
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

/** The status band: paused or working, the runs and jobs going, what waits for the person. */
export const statusOverview = Effect.fn('status.statusOverview')(function* (
  db: Executor,
  workerEnabled: boolean,
) {
  const settings = yield* getSettings(db)
  const [review] = yield* tryDb('status.reviewCount', () =>
    db
      .select({ n: count() })
      .from(cards)
      .where(and(eq(cards.status, 'review'), eq(cards.archived, false))),
  )
  const running = yield* tryDb('status.runningRuns', () =>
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
  const paused = yield* tryDb('status.pausedProjects', () =>
    db
      .select({ id: projects.id, name: projects.name, reason: projects.paused_reason })
      .from(projects)
      .where(and(eq(projects.archived, false), isNotNull(projects.paused_reason))),
  )
  const unread = yield* countUnreadAlerts(db)
  return {
    worker_enabled: workerEnabled,
    jobs: yield* tryDb('status.runningJobs', () =>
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
})

/** How much of each agent's usage windows is spent, and what holds each agent now. */
export const usageLimits = Effect.fn('status.usageLimits')(function* (
  ctx: Pick<AppContext, 'db' | 'worker'>,
) {
  const path = (yield* childEnv(ctx.worker))['PATH'] ?? ''
  const settings = yield* getSettings(ctx.db)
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
    claude: hasCli(ctx.worker.claudeBin, path) ? yield* claudeLimits(ctx.db) : null,
    codex: hasCli(ctx.worker.codexBin, path) ? yield* codexLimits() : null,
  }
})
