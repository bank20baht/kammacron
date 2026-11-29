import { parseTableQuery, tableQuery } from '@20baht/table-query'
import { and, asc, count, desc, eq, gt, inArray, lt, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'

import { firstRow, type Executor } from '../db'
import {
  cards,
  projects,
  runEvents,
  runSteps,
  runs,
  schedules,
  type Agent,
  type RunEventType,
  type RunStatus,
  type StepStatus,
} from '../db/schema'
import { runService } from '../effect/run'
import { badRequest, notFound } from './errors'

export type Run = typeof runs.$inferSelect

export type RunQuery = {
  project_id?: number | undefined
  card_id?: number | undefined
  status?: RunStatus | undefined
  limit?: number | undefined
  /** Runs older than this id (keyset paging, newest first). */
  before?: number | undefined
}

const queryRuns = (db: Executor, query: RunQuery = {}) => {
  const where: SQL[] = []
  if (query.project_id !== undefined) where.push(eq(runs.project_id, query.project_id))
  if (query.card_id !== undefined) where.push(eq(runs.card_id, query.card_id))
  if (query.status !== undefined) where.push(eq(runs.status, query.status))
  if (query.before !== undefined) where.push(lt(runs.id, query.before))
  return db
    .select({ run: runs, ...runLabels })
    .from(runs)
    .leftJoin(cards, eq(cards.id, runs.card_id))
    .leftJoin(schedules, eq(schedules.id, runs.schedule_id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(runs.id))
    .limit(Math.min(query.limit ?? 50, 200))
    .then((rows) => rows.map(withLabels))
}

/**
 * What names a run beside its id: the card a worker round ran, or the agent schedule that started
 * it. Select them with `leftJoin(cards)` and `leftJoin(schedules)`.
 */
export const runLabels = { card_title: cards.title, schedule_name: schedules.name }

const withLabels = (r: { run: Run; card_title: string | null; schedule_name: string | null }) => ({
  ...r.run,
  card_title: r.card_title,
  schedule_name: r.schedule_name,
})

const getRun = (db: Executor, id: number) =>
  Effect.gen(function* () {
    const [row] = yield* Effect.promise(async () => db.select().from(runs).where(eq(runs.id, id)))
    if (!row) return yield* notFound('run', id)
    return row
  })

/** How many events one answer holds: the page shows the newest, and asks for earlier ones by page. */
const RUN_EVENTS_PAGE = 200

/**
 * A run with its steps and a page of its events, oldest first, and how many it has in all:
 * the newest page by default, the page `before` a seq (the one the page holds is its oldest),
 * or the events `after` a seq (for a reader that already has the earlier ones).
 */
const readRunWithEvents = (
  db: Executor,
  id: number,
  page: { after?: number | undefined; before?: number | undefined } = {},
  limit = RUN_EVENTS_PAGE,
) =>
  Effect.gen(function* () {
    const run = yield* getRun(db, id)
    const ofRun = eq(runEvents.run_id, id)
    const { after, before } = page
    const events =
      after === undefined
        ? (yield* Effect.promise(async () =>
            db
              .select()
              .from(runEvents)
              .where(before === undefined ? ofRun : and(ofRun, lt(runEvents.seq, before)))
              .orderBy(desc(runEvents.seq))
              .limit(limit),
          )).reverse()
        : yield* Effect.promise(async () =>
            db
              .select()
              .from(runEvents)
              .where(and(ofRun, gt(runEvents.seq, after)))
              .orderBy(asc(runEvents.seq))
              .limit(limit),
          )
    const [total] = yield* Effect.promise(async () =>
      db.select({ n: count() }).from(runEvents).where(ofRun),
    )
    return {
      ...run,
      steps: yield* Effect.promise(async () => runStepsOf(db, id)),
      events,
      events_total: total?.n ?? 0,
    }
  })

const runStepsOf = (db: Executor, runId: number) =>
  db.select().from(runSteps).where(eq(runSteps.run_id, runId)).orderBy(asc(runSteps.position))

export const startStep = async (
  db: Executor,
  input: {
    run_id: number
    position: number
    kind: 'claude' | 'codex' | 'run'
    name: string
    command: string | null
  },
) =>
  firstRow(
    await db
      .insert(runSteps)
      .values({ ...input, status: 'running', started_at: new Date() })
      .returning(),
  )

export const endStep = async (
  db: Executor,
  id: number,
  patch: { status: StepStatus; exit_code?: number | null; output?: string | null },
) =>
  firstRow(
    await db
      .update(runSteps)
      .set({ ...patch, ended_at: new Date() })
      .where(eq(runSteps.id, id))
      .returning(),
  )

/** Steps after the one that stopped the run: written down as skipped, so the page shows them. */
export const skipSteps = (
  db: Executor,
  runId: number,
  steps: readonly {
    position: number
    kind: 'claude' | 'codex' | 'run'
    name: string
    command: string | null
  }[],
) =>
  steps.length === 0
    ? Promise.resolve()
    : db
        .insert(runSteps)
        .values(steps.map((s) => ({ ...s, run_id: runId, status: 'skipped' as const })))
        .then(() => undefined)

export const createRun = async (
  db: Executor,
  input: {
    project_id: number
    card_id: number | null
    schedule_id?: number | null
    agent?: Agent
    log_path: string | null
  },
) =>
  firstRow(
    await db
      .insert(runs)
      .values({ ...input, status: 'running' })
      .returning(),
  )

export const updateRun = async (
  db: Executor,
  id: number,
  patch: Partial<Omit<Run, 'id' | 'created_at' | 'updated_at'>>,
) => firstRow(await db.update(runs).set(patch).where(eq(runs.id, id)).returning())

export const addRunEvent = (
  db: Executor,
  runId: number,
  seq: number,
  event: { type: RunEventType; summary: string; data: unknown },
) =>
  db
    .insert(runEvents)
    .values({ run_id: runId, seq, type: event.type, summary: event.summary, data: event.data })

/** Earlier runs of a card, newest first, for the prompt of the next. */
export const previousRuns = (db: Executor, cardId: number, limit = 5) =>
  db.select().from(runs).where(eq(runs.card_id, cardId)).orderBy(desc(runs.id)).limit(limit)

/** On boot: a run still `running` died with the process. Returns their cards (null: none). */
export const markInterruptedRuns = async (db: Executor) => {
  const gone = await db
    .update(runs)
    .set({
      status: 'stale',
      ended_at: new Date(),
      error: 'the server stopped while this run was going',
      error_kind: 'crash',
    })
    .where(eq(runs.status, 'running'))
    .returning({ id: runs.id, card_id: runs.card_id })
  await stopRunningSteps(
    db,
    gone.map((g) => g.id),
  )
  return gone
}

/** Every running step of these runs ends as stopped (the server went away under them). */
export const stopRunningSteps = (db: Executor, runIds: readonly number[]) =>
  runIds.length === 0
    ? Promise.resolve()
    : db
        .update(runSteps)
        .set({ status: 'stopped', ended_at: new Date() })
        .where(and(inArray(runSteps.run_id, [...runIds]), eq(runSteps.status, 'running')))
        .then(() => undefined)

/** The Runs table's columns, as SQL text the query can search, filter and sort (@20baht/table-query). */
const runsTable = tableQuery(sql, {
  key: sql`${runs.id}`,
  columns: {
    id: sql`${runs.id}::text`,
    card: sql`coalesce('#' || ${runs.card_id}::text || ' ' || ${cards.title}, ${schedules.name}, '')`,
    status: sql`${runs.status}`,
    project: sql`${projects.id}::text`,
    started: sql`to_char(${runs.started_at}, 'YYYY-MM-DD HH24:MI')`,
    error: sql`coalesce(${runs.error_kind}, '')`,
    took: sql`coalesce((${runs.ended_at} - ${runs.started_at})::text, '')`,
    turns: sql`coalesce(${runs.num_turns}::text, '')`,
    cost: sql`coalesce(${runs.cost_usd}::text, '')`,
  },
  term: [
    sql`coalesce(${cards.title}, ${schedules.name}, '')`,
    sql`coalesce(${runs.summary}, '')`,
    sql`coalesce(${runs.error}, '')`,
  ],
  sortAs: {
    id: sql`${runs.id}`,
    started: sql`${runs.started_at}`,
    turns: sql`${runs.num_turns}`,
    cost: sql`${runs.cost_usd}`,
  },
})

export const runsService = {
  list: (db: Executor, query?: RunQuery) => Effect.promise(() => queryRuns(db, query)),
  get: readRunWithEvents,
  search: (db: Executor, body: Record<string, unknown>) =>
    Effect.gen(function* () {
      const parsed = parseTableQuery(body)
      if (!parsed.ok) return yield* badRequest('BAD_QUERY', parsed.message)
      const unknown = runsTable.unknownColumn(parsed.query)
      if (unknown) return yield* badRequest('UNKNOWN_COLUMN', `unknown column ${unknown}`)
      const where = runsTable.where(parsed.query)
      const { limit, offset } = runsTable.page(parsed.query)
      const sorted = runsTable.orderBy(parsed.query)
      const rows = yield* Effect.promise(async () =>
        db
          .select({ run: runs, ...runLabels, project_name: projects.name })
          .from(runs)
          .leftJoin(cards, eq(cards.id, runs.card_id))
          .leftJoin(schedules, eq(schedules.id, runs.schedule_id))
          .innerJoin(projects, eq(projects.id, runs.project_id))
          .where(where)
          .orderBy(...(sorted.length ? sorted : [sql`${runs.id} desc`]))
          .limit(limit)
          .offset(offset),
      )
      const [total] = yield* Effect.promise(async () =>
        db
          .select({ n: count() })
          .from(runs)
          .leftJoin(cards, eq(cards.id, runs.card_id))
          .leftJoin(schedules, eq(schedules.id, runs.schedule_id))
          .innerJoin(projects, eq(projects.id, runs.project_id))
          .where(where),
      )
      return {
        rows: rows.map(withLabels),
        total: total?.n ?? 0,
      }
    }),
}

export const listRuns = (...args: Parameters<typeof queryRuns>) =>
  runService(runsService.list(...args))
export const getRunWithEvents = (...args: Parameters<typeof readRunWithEvents>) =>
  runService(readRunWithEvents(...args))
