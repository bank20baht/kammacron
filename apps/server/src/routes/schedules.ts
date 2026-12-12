import { liveMacro, liveRoute } from '@20baht/live/elysia'
import { Elysia, t } from 'elysia'

import type { AppContext } from '../context'
import { AGENTS, LEFTOVER_WINDOWS, OVERLAPS } from '../db/schema'
import { runService } from '../effect/run'
import { scheduleService } from '../services/schedules'
import { idParams, oneOf } from './params'

const Id = idParams()

/** What a schedule may say of itself, on create and (each optional) on change. */
const scheduleFields = {
  name: t.String({ minLength: 1, maxLength: 120 }),
  command: t.Nullable(t.String({ minLength: 1 })),
  url: t.Nullable(
    t.String({
      minLength: 1,
      maxLength: 2000,
      description:
        'Fetch this http(s) URL instead of running a command: an unexpected status fails, as a command does',
    }),
  ),
  expect_status: t.Nullable(
    t.Integer({
      minimum: 100,
      maximum: 599,
      description: 'The status the URL must answer with; null: any from 200 to 399',
    }),
  ),
  playbook: t.Nullable(
    t.String({ minLength: 1, description: 'Run this playbook instead of a command' }),
  ),
  agent: t.Nullable(
    oneOf(AGENTS, { description: 'Run this agent with `prompt`: claude or codex' }),
  ),
  fallback_agent: t.Nullable(
    oneOf(AGENTS, {
      description:
        'The other agent, run with the same prompt while `agent` is at its usage limit or signed out (its own default model); null: the job waits',
    }),
  ),
  leftover: t.Nullable(
    t.Object(
      {
        window: oneOf(LEFTOVER_WINDOWS, {
          description: "Which of the agent's windows: short (the 5-hour one) or week",
        }),
        left: t.Number({
          minimum: 0.05,
          maximum: 1,
          description: 'At least this much of it unspent (0.3: 30%)',
        }),
        within_minutes: t.Integer({
          minimum: 5,
          maximum: 7 * 24 * 60,
          description: 'And it resets within this many minutes',
        }),
      },
      {
        description:
          "An agent job that spends usage before it goes unused: at each of its times (every 10 minutes suits it) it runs only while the agent's window has `left` unspent and resets within `within_minutes`; null: it runs at every time",
      },
    ),
  ),
  prompt: t.Nullable(t.String({ maxLength: 20_000, description: "The agent's task" })),
  use_board: t.Boolean({
    description: "The agent's prompt comes with the open auto-pilot cards and how to take one",
  }),
  model: t.Nullable(t.String({ description: "The agent's model; empty: its default" })),
  claude_agent: t.Nullable(
    t.String({
      minLength: 1,
      maxLength: 200,
      description:
        'Claude runs as this Claude Code agent (list_agent_options); null: Claude itself',
    }),
  ),
  cron: t.Nullable(
    t.String({
      minLength: 1,
      maxLength: 120,
      description:
        'minute hour day-of-month month day-of-week, local time; null: every interval_minutes',
    }),
  ),
  interval_minutes: t.Integer({ minimum: 5, maximum: 7 * 24 * 60 }),
  timezone: t.Nullable(
    t.String({
      minLength: 1,
      maxLength: 64,
      description: "The IANA zone cron is read in (Asia/Bangkok); null: the server's own",
    }),
  ),
  random_minutes: t.Integer({
    minimum: 0,
    maximum: 7 * 24 * 60,
    description:
      'A random time: each cron time opens a window this many minutes long and the job runs once in it, at a minute picked anew each time (cron "0 9 * * *" with 240: some time from 09:00 to 13:00). 0: on the cron time itself. Needs cron',
  }),
  timeout_minutes: t.Nullable(
    t.Integer({
      minimum: 1,
      maximum: 24 * 60,
      description: 'A command is ended after this long; null: 30 minutes (a URL: 30 seconds)',
    }),
  ),
  retries: t.Integer({
    minimum: 0,
    maximum: 5,
    description: 'How many more times a failing command or URL is tried before it counts as failed',
  }),
  overlap: oneOf(OVERLAPS, {
    description:
      'A command or URL still going at its next time: skip that time, queue it, or run in parallel',
  }),
  card_tags: t.Array(t.String()),
  enabled: t.Boolean(),
}

/** A project's cron jobs, and what one can run on this machine. */
export const scheduleRoutes = (ctx: AppContext) =>
  new Elysia()
    .use(liveMacro(ctx.live))
    .get(
      '/projects/:id/agents',
      ({ params }) => runService(scheduleService.agents(ctx, Number(params.id))),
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
      ({ params }) => runService(scheduleService.list(ctx.db, Number(params.id))),
      {
        params: Id,
        live: liveRoute(ctx.live, { topics: () => ['schedules'], key: 'id' }),
        detail: {
          operationId: 'list_schedules',
          summary: 'The cron jobs of a project: commands, playbooks and agents on a timer',
        },
      },
    )
    .post(
      '/projects/:id/schedules',
      ({ params, body }) => runService(scheduleService.create(ctx.db, Number(params.id), body)),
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
    .get(
      '/schedules/:id',
      ({ params }) => runService(scheduleService.get(ctx.db, Number(params.id))),
      { params: Id },
    )
    .patch(
      '/schedules/:id',
      ({ params, body }) => runService(scheduleService.update(ctx.db, Number(params.id), body)),
      {
        params: Id,
        body: t.Partial(t.Object(scheduleFields)),
        detail: { operationId: 'update_schedule', summary: 'Change or turn off a schedule' },
      },
    )
    .get(
      '/schedules/:id/runs',
      ({ params, query }) =>
        runService(scheduleService.runs(ctx.db, Number(params.id), query.limit ?? 50)),
      {
        params: Id,
        query: t.Object({ limit: t.Optional(t.Numeric({ minimum: 1, maximum: 500 })) }),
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
      ({ params }) => runService(scheduleService.runNow(ctx, Number(params.id))),
      {
        params: Id,
        detail: { operationId: 'run_schedule_now', summary: 'Run this cron job now' },
      },
    )
    .post(
      '/schedules/:id/stop',
      ({ params }) => runService(scheduleService.stop(ctx, Number(params.id))),
      {
        params: Id,
        detail: {
          operationId: 'stop_schedule',
          summary: 'Stop a command or URL check that is going now',
        },
      },
    )
    // a person's to do, never an agent's: not an MCP tool
    .delete(
      '/schedules/:id',
      ({ params }) => runService(scheduleService.remove(ctx.db, Number(params.id))),
      {
        params: Id,
        detail: {
          operationId: 'delete_schedule',
          summary: 'Remove a cron job (its runs stay); turning it off keeps it',
        },
      },
    )
