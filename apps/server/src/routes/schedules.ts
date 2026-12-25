import { liveMacro, liveRoute } from '@20baht/live/elysia'
import { Elysia, t } from 'elysia'

import type { AppContext } from '../context'
import { scheduleFields } from './schedule-schema'
import { syncConfig } from '../services/config'
import { runService } from '../effect/run'
import {
  createSchedule,
  deleteSchedule,
  getSchedule,
  listAgentOptions,
  listScheduleRuns,
  listSchedules,
  runScheduleNow,
  stopSchedule,
  updateSchedule,
} from '../services/schedules'
import { idParams, whole } from './params'

const Id = idParams()

/** A project's cron jobs, and what one can run on this machine. */
export const scheduleRoutes = (ctx: AppContext) =>
  new Elysia()
    .use(liveMacro(ctx.live))
    .post(
      '/projects/:id/config',
      ({ params, body }) =>
        runService(syncConfig(ctx.db, Number(params.id), body.config, body.apply)),
      {
        params: Id,
        body: t.Object({ config: t.Unknown(), apply: t.Boolean() }),
      },
    )
    .get(
      '/projects/:id/agents',
      ({ params }) => runService(listAgentOptions(ctx, Number(params.id))),
      {
        params: Id,
        detail: {
          operationId: 'list_agent_options',
          summary:
            "What a project's cron job can run: Claude and Codex when this machine has them (null when not), Claude Code agents the project can call on, and each one's models",
        },
      },
    )
    .get(
      '/projects/:id/schedules',
      ({ params }) => runService(listSchedules(ctx.db, Number(params.id))),
      {
        params: Id,
        live: liveRoute(ctx.live, { topics: () => ['schedules', 'schedule_runs'], key: 'id' }),
        detail: {
          operationId: 'list_schedules',
          summary:
            'The cron jobs of a project: commands, playbooks and agents on a timer; `running_count` is how many of its commands or URL checks are going now',
        },
      },
    )
    .post(
      '/projects/:id/schedules',
      ({ params, body }) => runService(createSchedule(ctx.db, Number(params.id), body)),
      {
        params: Id,
        body: t.Composite([
          t.Object({ name: scheduleFields.name }),
          t.Partial(t.Omit(t.Object(scheduleFields), ['name'])),
        ]),
        detail: {
          operationId: 'create_schedule',
          summary: 'Add a cron job: a command, a playbook, or Claude or Codex with a prompt',
        },
      },
    )
    .get('/schedules/:id', ({ params }) => runService(getSchedule(ctx.db, Number(params.id))), {
      params: Id,
    })
    .patch(
      '/schedules/:id',
      ({ params, body }) => runService(updateSchedule(ctx.db, Number(params.id), body)),
      {
        params: Id,
        body: t.Partial(t.Object(scheduleFields)),
        detail: { operationId: 'update_schedule', summary: 'Change or turn off a schedule' },
      },
    )
    .get(
      '/schedules/:id/runs',
      ({ params, query }) =>
        runService(listScheduleRuns(ctx.db, Number(params.id), query.limit ?? 50)),
      {
        params: Id,
        query: t.Object({ limit: t.Optional(whole({ minimum: 1, maximum: 500 })) }),
        live: liveRoute(ctx.live, {
          topics: ({ params }) => [`schedule_runs@schedule_id=${params['id'] ?? ''}`],
          key: 'id',
        }),
        detail: {
          operationId: 'list_schedule_runs',
          summary:
            'The times a command or URL cron job ran, newest first: how each ended, how long it took and the end of what it printed',
          mcp: true,
        },
      },
    )
    // a person's to do: neither is an MCP tool
    .post(
      '/schedules/:id/run-now',
      ({ params }) => runService(runScheduleNow(ctx, Number(params.id))),
      {
        params: Id,
        detail: { operationId: 'run_schedule_now', summary: 'Run this cron job now' },
      },
    )
    .post('/schedules/:id/stop', ({ params }) => runService(stopSchedule(ctx, Number(params.id))), {
      params: Id,
      detail: {
        operationId: 'stop_schedule',
        summary: 'Stop a command or URL check that is going now',
      },
    })
    // a person's to do, never an agent's: not an MCP tool
    .delete(
      '/schedules/:id',
      ({ params }) => runService(deleteSchedule(ctx.db, Number(params.id))),
      {
        params: Id,
        detail: {
          operationId: 'delete_schedule',
          summary: 'Remove a cron job (its runs stay); turning it off keeps it',
        },
      },
    )
