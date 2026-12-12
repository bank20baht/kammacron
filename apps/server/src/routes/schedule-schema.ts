import { t } from 'elysia'
import { AGENTS, BACKOFF, MISSED, DUPLICATES, LEFTOVER_WINDOWS, OVERLAPS } from '../db/schema'
import { oneOf } from './params'
/** What a schedule may say of itself, on create and (each optional) on change. */
export const scheduleFields = {
  ssh_host: t.Nullable(t.String({ pattern: '^[a-zA-Z0-9_][a-zA-Z0-9_.@-]{0,253}$' })),
  docker_image: t.Nullable(t.String({ pattern: '^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,254}$' })),
  create_card: t.Nullable(
    t.Object(
      {
        title: t.String({ minLength: 1, maxLength: 300 }),
        body: t.Optional(t.String({ maxLength: 20000 })),
        tags: t.Optional(t.Array(t.String())),
        owner: t.Optional(oneOf(['human', 'auto-pilot'])),
        duplicate: t.Optional(oneOf(DUPLICATES)),
      },
      { additionalProperties: false },
    ),
  ),
  backoff: oneOf(BACKOFF),
  missed: oneOf(MISSED),
  suspend_after_failures: t.Nullable(t.Integer({ minimum: 1, maximum: 100000 })),
  notify_after_failures: t.Nullable(t.Integer({ minimum: 2, maximum: 100000 })),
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
