import { Elysia, t } from 'elysia'

import type { AppContext } from '../context'
import { runService } from '../effect/run'
import { systemInfo, weeklyStats } from '../services/admin'
import { whole } from './params'

/** Settings' system box and the weekly numbers. None are tools. */
export const adminRoutes = (ctx: AppContext) =>
  new Elysia()
    .get('/system', () => runService(systemInfo(ctx)), {
      detail: { operationId: 'get_system', summary: 'The tools the worker finds, and where' },
    })
    .get('/stats', ({ query }) => runService(weeklyStats(ctx.db, query)), {
      query: t.Object({
        weeks: t.Optional(whole({ minimum: 1, maximum: 52 })),
        project_id: t.Optional(whole()),
      }),
      detail: {
        operationId: 'get_stats',
        summary: 'Runs per week: done, to review, failed, cost',
      },
    })
