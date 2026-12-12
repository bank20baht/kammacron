import { liveMacro, liveRoute } from '@20baht/live/elysia'
import { Effect } from 'effect'
import { Elysia, t } from 'elysia'

import type { AppContext } from '../context'
import { RUN_STATUSES } from '../db/schema'
import { runService } from '../effect/run'
import { executions, jobById } from '../services/executions'
import { runsService } from '../services/runs'
import { idParams, oneOf } from './params'

/** Runs as a person and an agent read them: the list, the searched table, one run with its events. */
export const runRoutes = (ctx: AppContext) =>
  new Elysia()
    .use(liveMacro(ctx.live))
    .get('/executions', ({ query }) => executions(ctx.db, query), {
      query: t.Object({
        project_id: t.Optional(t.Numeric()),
        schedule_id: t.Optional(t.Numeric()),
        failed: t.Optional(t.BooleanString()),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
      }),
    })
    .get(
      '/jobs/:id',
      async ({ params }) => ({
        ...(await jobById(ctx.db, Number(params.id))),
        live: ctx.scheduler?.jobTail(Number(params.id)) ?? null,
      }),
      { params: idParams() },
    )
    .post(
      '/jobs/:id/stop',
      ({ params, status }) =>
        ctx.scheduler?.stopJob(Number(params.id))
          ? { ok: true }
          : status(409, { message: 'Job is not running' }),
      { params: idParams() },
    )
    .post('/executions/stop', () => ctx.scheduler?.stopAll() ?? { stopped: 0 })
    .get('/runs', ({ query }) => runService(runsService.list(ctx.db, query)), {
      query: t.Object({
        project_id: t.Optional(t.Numeric()),
        card_id: t.Optional(t.Numeric()),
        status: t.Optional(oneOf(RUN_STATUSES)),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
        before: t.Optional(t.Numeric({ description: 'Runs older than this run id' })),
      }),
      live: liveRoute(ctx.live, { topics: () => ['runs'], key: 'id' }),
      detail: { operationId: 'list_runs', summary: 'Worker runs, newest first' },
    })
    .post(
      '/runs/search',
      ({ body, status }) =>
        runService(
          runsService.search(ctx.db, body).pipe(
            Effect.match({
              onSuccess: (result) => result,
              onFailure: ({ code, message }) => status(400, { code, message }),
            }),
          ),
        ),
      {
        body: t.Record(t.String(), t.Unknown(), { description: 'A <baht-table> query' }),
        live: liveRoute(ctx.live, { topics: () => ['runs'], key: 'id', rows: 'rows' }),
        detail: {
          operationId: 'search_runs',
          summary: 'Runs searched, filtered, sorted and paged',
        },
      },
    )
    .get(
      '/runs/:id',
      ({ params, query }) =>
        runService(
          runsService.get(ctx.db, Number(params.id), { after: query.after, before: query.before }),
        ),
      {
        params: idParams('Run id'),
        query: t.Object({
          after: t.Optional(t.Numeric({ description: 'Only events after this seq, oldest first' })),
          before: t.Optional(
            t.Numeric({ description: 'The page of events just before this seq (earlier ones)' }),
          ),
        }),
        // keyed by seq: while a run streams, a viewer gets the new events, not the whole run again
        live: liveRoute(ctx.live, {
          topics: ({ params }) => [
            `runs:${params['id'] ?? ''}`,
            `run_events@run_id=${params['id'] ?? ''}`,
            `run_steps@run_id=${params['id'] ?? ''}`,
          ],
          key: 'seq',
          rows: 'events',
        }),
        detail: {
          operationId: 'get_run',
          summary:
            "A run's summary, error, permission denials and its newest 200 events (`before` for earlier ones, `events_total` for how many): why a run failed",
          mcp: true,
        },
      },
    )
