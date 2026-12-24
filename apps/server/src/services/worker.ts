import { Effect } from 'effect'

import type { AppContext } from '../context'
import { approveCard } from '../worker/approve'
import { childEnv } from '../worker/env'
import { checkDir } from '../worker/git'
import { getCard, moveCard, updateCard } from './cards'
import { conflict } from './errors'
import { getProject, updateProject } from './projects'
import { getSettings } from './settings'

type WorkerContext = Pick<AppContext, 'db' | 'scheduler' | 'worker'>

export const stopRun = Effect.fn('worker.stopRun')(function* (ctx: WorkerContext, runId: string) {
  if (!ctx.scheduler?.stopRun(Number(runId)))
    return yield* conflict('NOT_RUNNING', `run ${runId} is not running`)
  return { ok: true as const }
})

export const retryCard = Effect.fn('worker.retryCard')(function* (ctx: WorkerContext, id: number) {
  const card = yield* getCard(ctx.db, id)
  const scheduler = ctx.scheduler
  if (!scheduler) return yield* conflict('NO_WORKER', 'the worker is not running in this process')
  return yield* scheduler.retryCard(card)
})

export const runNow = Effect.fn('worker.runNow')(function* (ctx: WorkerContext, id: number) {
  const project = yield* getProject(ctx.db, id)
  if (!project.repo_path) return yield* conflict('NO_REPO', 'link a repo first')
  if (!ctx.scheduler)
    return yield* conflict('NO_WORKER', 'the worker is not running in this process')
  const settings = yield* getSettings(ctx.db)
  if (settings.paused || project.archived || project.paused_reason || !project.worker_enabled)
    return yield* conflict('PAUSED', 'Enable and resume the project worker first')
  ctx.scheduler.runNow(project.id)
  return { ok: true as const }
})

export const resumeProject = Effect.fn('worker.resumeProject')((ctx: WorkerContext, id: number) =>
  updateProject(ctx.db, id, { paused_reason: null }, ctx.worker.dataDir),
)

export const checkRepo = Effect.fn('worker.checkRepo')(function* (ctx: WorkerContext, id: number) {
  const { repo_path: path } = yield* getProject(ctx.db, id)
  if (!path) return yield* conflict('NO_REPO', 'no directory set')
  const env = yield* childEnv(ctx.worker)
  return yield* checkDir(path, env)
})

/** The person agrees with what a card in review left. */
export const approveReview = Effect.fn('worker.approveReview')((ctx: WorkerContext, id: number) =>
  approveCard(ctx.db, id),
)

/** The person takes the card: it is theirs (`human`), and the worker leaves it. */
export const takeAsPerson = Effect.fn('worker.takeAsPerson')(function* (
  ctx: WorkerContext,
  id: number,
) {
  yield* getCard(ctx.db, id)
  return yield* updateCard(ctx.db, id, { human: true })
})

export const returnCard = Effect.fn('worker.returnCard')((ctx: WorkerContext, id: number) =>
  moveCard(ctx.db, id, { status: 'todo' }),
)
