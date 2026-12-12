import { liveMacro, liveRoute } from '@20baht/live/elysia'
import { Effect } from 'effect'
import { Elysia, t } from 'elysia'

import type { AppContext } from '../context'
import { runService } from '../effect/run'
import { alertService } from '../services/alerts'
import { calendarService } from '../services/calendar'
import { statusService } from '../services/status'

/** How the install is doing: the status band, usage limits, alerts and the calendar. */
export const statusRoutes = (ctx: AppContext) =>
  new Elysia()
    .use(liveMacro(ctx.live))
    .get('/status', () => runService(statusService.overview(ctx.db, ctx.scheduler !== null)), {
      live: liveRoute(ctx.live, {
        topics: () => ['settings', 'schedule_runs', 'runs', 'cards', 'projects', 'alerts'],
      }),
      detail: {
        operationId: 'get_status',
        summary: 'Paused or working, the run going, cards in review',
      },
    })
    .get('/limits', () => runService(statusService.limits(ctx)), {
      detail: {
        operationId: 'get_usage_limits',
        summary:
          "How much of Claude's and Codex's usage windows is spent (null for a CLI this machine has not): Claude's as kammacron's last Claude run reported them, Codex's from its session files",
      },
    })
    .get(
      '/alerts',
      ({ query }) => runService(alertService.list(ctx.db, { unread: query.unread ?? false })),
      {
        query: t.Object({ unread: t.Optional(t.BooleanString()) }),
        live: liveRoute(ctx.live, { topics: () => ['alerts'], key: 'id' }),
        detail: { operationId: 'list_alerts', summary: 'What the program wants you to see' },
      },
    )
    .post('/alerts/read', ({ body }) => runService(alertService.markRead(ctx.db, body.ids)), {
      body: t.Object({ ids: t.Array(t.Integer()) }),
      detail: { operationId: 'read_alerts', summary: 'Mark alerts read' },
    })
    .get(
      '/calendar',
      ({ query, status }) =>
        Effect.runPromise(
          calendarService
            .read(ctx.db, async () => ctx.scheduler?.status() ?? null, query)
            .pipe(
              Effect.match({
                onSuccess: (calendar) => calendar,
                onFailure: ({ code, message }) => status(400, { code, message }),
              }),
            ),
        ),
      {
        query: t.Object({
          from: t.String({ format: 'date-time', description: 'Start of the range (ISO instant)' }),
          to: t.String({ format: 'date-time', description: 'End of the range, excluded' }),
        }),
        live: liveRoute(ctx.live, { topics: () => ['projects', 'schedules', 'runs', 'settings'] }),
        detail: {
          operationId: 'get_calendar',
          summary:
            'The cron jobs (worker rounds, schedules, housekeeping) with their next run, and the runs in a range (agent runs, and the times command schedules ran)',
          mcp: true,
        },
      },
    )
