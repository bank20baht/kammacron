import { Effect } from 'effect'

import type { AppContext } from '../context'
import { childEnv } from '../worker/env'
import { checkDir } from '../worker/git'
import { addComment, cardRow, getCard, moveCard, updateCard } from './cards'
import { conflict, invalid } from './errors'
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

/**
 * Approve: the person read what the run left and agrees; the card is done. kammacron merges and
 * pushes nothing itself: where the work went is the playbook's business.
 */
export const approveReview = Effect.fn('worker.approveReview')(function* (
  ctx: WorkerContext,
  id: number,
) {
  const card = yield* cardRow(ctx.db, id)
  if (card.status !== 'review')
    return yield* invalid('NOT_IN_REVIEW', `card #${String(id)} is ${card.status}, not review`)
  yield* addComment(ctx.db, id, { author: 'user', body: 'Approved.' })
  return yield* moveCard(ctx.db, id, { status: 'done' })
})

/** The person takes the card: it is theirs (`human`), and the worker leaves it. */
export const takeAsPerson = Effect.fn('worker.takeAsPerson')((ctx: WorkerContext, id: number) =>
  updateCard(ctx.db, id, { human: true }),
)

export const returnCard = Effect.fn('worker.returnCard')((ctx: WorkerContext, id: number) =>
  moveCard(ctx.db, id, { status: 'todo' }),
)
