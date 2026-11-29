import { liveMacro, liveRoute } from '@20baht/live/elysia'
import { Elysia, t } from 'elysia'

import type { AppContext } from '../context'
import { AGENTS } from '../db/schema'
import { runService } from '../effect/run'
import { scheduleService } from '../services/schedules'
import { idParams, oneOf } from './params'

const Id = idParams()

/** What a schedule may say of itself, on create and (each optional) on change. */
const scheduleFields = {
  name: t.String({ minLength: 1, maxLength: 120 }),
  command: t.Nullable(t.String({ minLength: 1 })),
  playbook: t.Nullable(
    t.String({ minLength: 1, description: 'Run this playbook instead of a command' }),
  ),
  agent: t.Nullable(
    oneOf(AGENTS, { description: 'Run this agent with `prompt`: claude or codex' }),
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
    .patch(
      '/schedules/:id',
      ({ params, body }) => runService(scheduleService.update(ctx.db, Number(params.id), body)),
      {
        params: Id,
        body: t.Partial(t.Object(scheduleFields)),
        detail: { operationId: 'update_schedule', summary: 'Change or turn off a schedule' },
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
