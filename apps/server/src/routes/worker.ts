import { Elysia } from 'elysia'

import type { AppContext } from '../context'
import { runService } from '../effect/run'
import { workerService } from '../services/worker'
import { idParams } from './params'

const Id = idParams()

/**
 * What steers the worker: stop a run, run a project now, resume it, and the review decisions on a
 * card. The person's, never a tool: none of these is offered over MCP.
 */
export const workerRoutes = (ctx: AppContext) =>
  new Elysia()
    .post(
      '/cards/:id/retry',
      ({ params }) => runService(workerService.retry(ctx, Number(params.id))),
      {
        params: Id,
        detail: { operationId: 'retry_card', summary: 'Run just this card again' },
      },
    )
    .post('/runs/:id/stop', ({ params }) => runService(workerService.stop(ctx, params.id)), {
      params: Id,
      detail: { operationId: 'stop_run', summary: 'Stop a run; its card returns to todo' },
    })
    .post(
      '/projects/:id/run-now',
      ({ params }) => runService(workerService.runNow(ctx, Number(params.id))),
      {
        params: Id,
        detail: { operationId: 'run_project_now', summary: 'Run a round of this project now' },
      },
    )
    .post(
      '/projects/:id/resume',
      ({ params }) => runService(workerService.resume(ctx, Number(params.id))),
      {
        params: Id,
        detail: {
          operationId: 'resume_project',
          summary: 'Clear a pause the program set on a project',
        },
      },
    )
    .post(
      '/projects/:id/check-repo',
      ({ params }) => runService(workerService.checkRepo(ctx, Number(params.id))),
      {
        params: Id,
        detail: {
          operationId: 'check_repo',
          summary: 'Is the directory there, and what kammacron finds in it (git, instructions)?',
        },
      },
    )
    .post(
      '/cards/:id/approve',
      ({ params }) => runService(workerService.approve(ctx, Number(params.id))),
      {
        params: Id,
        detail: {
          operationId: 'approve_card',
          summary: 'Agree with what a card in review left: it is done',
        },
      },
    )
    .post(
      '/cards/:id/take',
      ({ params }) => runService(workerService.take(ctx, Number(params.id))),
      {
        params: Id,
        detail: { operationId: 'take_card', summary: 'Take a card yourself (sets human)' },
      },
    )
    .post(
      '/cards/:id/return',
      ({ params }) => runService(workerService.returnCard(ctx, Number(params.id))),
      {
        params: Id,
        detail: { operationId: 'return_card', summary: 'Put a card back in todo' },
      },
    )
