import { Effect } from 'effect'

import type { AppContext } from '../context'
import { fromServicePromise } from '../effect/run'
import { approveCard } from '../worker/approve'
import { childEnv } from '../worker/env'
import { checkDir } from '../worker/git'
import { cardService } from './cards'
import { conflict } from './errors'
import { getSettings } from './settings'
import { projectService } from './projects'

type WorkerContext = Pick<AppContext, 'db' | 'scheduler' | 'worker'>

export const workerService = {
  stop: (ctx: WorkerContext, runId: string) =>
    Effect.gen(function* () {
      if (!ctx.scheduler?.stopRun(Number(runId)))
        return yield* conflict('NOT_RUNNING', `run ${runId} is not running`)
      return { ok: true as const }
    }),

  retry: (ctx: WorkerContext, id: number) =>
    Effect.gen(function* () {
      const card = yield* cardService.get(ctx.db, id)
      const scheduler = ctx.scheduler
      if (!scheduler)
        return yield* conflict('NO_WORKER', 'the worker is not running in this process')
      return yield* fromServicePromise(() => scheduler.retryCard(card))
    }),

  runNow: (ctx: WorkerContext, id: number) =>
    Effect.gen(function* () {
      const project = yield* projectService.get(ctx.db, id)
      if (!project.repo_path) return yield* conflict('NO_REPO', 'link a repo first')
      if (!ctx.scheduler)
        return yield* conflict('NO_WORKER', 'the worker is not running in this process')
      const settings = yield* Effect.promise(() => getSettings(ctx.db))
      if (settings.paused || project.archived || project.paused_reason || !project.worker_enabled)
        return yield* conflict('PAUSED', 'Enable and resume the project worker first')
      ctx.scheduler.runNow(project.id)
      return { ok: true as const }
    }),

  resume: (ctx: WorkerContext, id: number) =>
    projectService.update(ctx.db, id, { paused_reason: null }, ctx.worker.dataDir),

  checkRepo: (ctx: WorkerContext, id: number) =>
    Effect.gen(function* () {
      const { repo_path: path } = yield* projectService.get(ctx.db, id)
      if (!path) return yield* conflict('NO_REPO', 'no directory set')
      const env = yield* Effect.promise(() => childEnv(ctx.worker))
      return yield* Effect.promise(() => checkDir(path, env))
    }),

  approve: (ctx: WorkerContext, id: number) => fromServicePromise(() => approveCard(ctx.db, id)),

  take: (ctx: WorkerContext, id: number) =>
    Effect.gen(function* () {
      yield* cardService.get(ctx.db, id)
      return yield* cardService.update(ctx.db, id, { human: true })
    }),

  returnCard: (ctx: WorkerContext, id: number) => cardService.move(ctx.db, id, { status: 'todo' }),
}
