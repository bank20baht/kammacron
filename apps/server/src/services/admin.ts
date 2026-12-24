import { homedir } from 'node:os'

import { and, eq, gte, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import type { AppContext } from '../context'
import type { Executor } from '../db'
import { runs } from '../db/schema'
import { childEnv } from '../worker/env'
import { exec } from '../worker/git'
import { getSettings } from './settings'
import { dual } from '../effect/bridge'

/** Where a tool is on the worker's PATH, and its version line. */
const locate = async (name: string, env: Record<string, string>) => {
  const where = await dual(exec(['sh', '-c', `command -v ${name}`], { cwd: homedir(), env }))
  if (where.code !== 0) return { name, path: null, version: null }
  const path = where.stdout.trim()
  const version = await dual(exec([path, '--version'], { cwd: homedir(), env, timeoutMs: 10_000 }))
  return { name, path, version: (version.stdout || version.stderr).trim().split('\n')[0] ?? null }
}

type SystemContext = Pick<AppContext, 'db' | 'scheduler' | 'worker'>

export const adminService = {
  system: (ctx: SystemContext) =>
    Effect.gen(function* () {
      const env = yield* Effect.promise(() => dual(childEnv(ctx.worker)))
      const settings = yield* Effect.promise(() => dual(getSettings(ctx.db)))
      const tools = yield* Effect.promise(() =>
        Promise.all(['claude', 'codex', 'git', 'bun'].map((name) => locate(name, env))),
      )
      return {
        data_dir: ctx.worker.dataDir,
        path: env['PATH'] ?? '',
        path_source: settings.worker_path ? ('settings' as const) : ('process' as const),
        tools,
        platform: process.platform,
        // the zone a job with no zone of its own runs in: the web names it beside the times
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        worker: ctx.scheduler !== null,
      }
    }),
  stats: (db: Executor, query: { weeks?: number; project_id?: number }) =>
    Effect.gen(function* () {
      const weeks = query.weeks ?? 8
      const since = new Date(Date.now() - weeks * 7 * 24 * 60 * 60_000)
      const where =
        query.project_id === undefined
          ? gte(runs.started_at, since)
          : and(gte(runs.started_at, since), eq(runs.project_id, query.project_id))
      const rows = yield* Effect.promise(async () =>
        db
          .select({
            week: sql<string>`to_char(date_trunc('week', ${runs.started_at}), 'YYYY-MM-DD')`,
            runs: sql<number>`count(*)::int`,
            done: sql<number>`count(*) filter (where ${runs.status} = 'succeeded')::int`,
            review: sql<number>`count(*) filter (where ${runs.status} = 'review')::int`,
            failed: sql<number>`count(*) filter (where ${runs.status} in ('failed', 'stale', 'stopped'))::int`,
            cost: sql<number>`coalesce(sum(${runs.cost_usd}), 0)::float`,
            turns: sql<number>`coalesce(sum(${runs.num_turns}), 0)::int`,
          })
          .from(runs)
          .where(where)
          .groupBy(sql`1`)
          .orderBy(sql`1`),
      )
      const total = rows.reduce(
        (acc, r) => ({
          runs: acc.runs + r.runs,
          done: acc.done + r.done,
          review: acc.review + r.review,
          cost: acc.cost + r.cost,
        }),
        { runs: 0, done: 0, review: 0, cost: 0 },
      )
      return {
        weeks: rows,
        total: { ...total, review_rate: total.runs ? total.review / total.runs : 0 },
      }
    }),
}
