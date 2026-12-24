import { tryDb, explain, transaction, tryFile } from '../effect/run'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { and, eq, inArray, isNotNull, lt, or, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'

import type { Executor } from '../db'
import { purgeOrphans } from './attachments'
import { purgeOAuth } from './oauth-storage'
import {
  alerts,
  attachments,
  cardWaitsOn,
  cards,
  comments,
  projects,
  runEvents,
  runSteps,
  runs,
  scheduleRuns,
  schedules,
  settings,
} from '../db/schema'
import { Fault } from '../effect/errors'

/**
 * What kammacron keeps, for how long, and the housekeeping that lets go of the rest: run logs
 * (events and raw files), step output, runs, done cards (archived), archived cards (removed), read
 * alerts. A null length keeps that kind until a person removes it. Projects, cron jobs, playbooks
 * and settings are never removed here: only a person does that (`removeProject`, `removeSchedule`,
 * not offered to agents).
 */

export const RETENTION_KEYS = [
  'run_log_retention_days',
  'step_output_retention_days',
  'run_retention_days',
  'done_card_archive_days',
  'archived_card_retention_days',
  'alert_retention_days',
] as const
export type RetentionKey = (typeof RETENTION_KEYS)[number]
export type Retention = Record<RetentionKey, number | null>

/** Each kind of data: how many there are, how many the lengths let go now, and their bytes. */
type DataKind = { key: RetentionKey; total: number; due: number; bytes: number | null }

const before = (days: number) => sql`now() - make_interval(days => ${days})`
const older = (column: Parameters<typeof lt>[0], days: number) => lt(column, before(days))

/** Where runs keep their raw stream (`logs/runs/<run id>.jsonl`), whatever started them. */
export const runLogDir = (dataDir: string) => join(dataDir, 'logs', 'runs')

type LogFile = { path: string; runId: number | null; bytes: number; mtime: number }

const logFiles = Effect.fn('retention.logFiles')(function* (dataDir: string) {
  const dir = runLogDir(dataDir)
  // a folder that cannot be listed (no run has written one yet) holds no files
  const names = yield* tryFile('list', dir, () => readdir(dir)).pipe(
    Effect.orElseSucceed((): string[] => []),
  )
  const files: LogFile[] = []
  for (const name of names.filter((n) => n.endsWith('.jsonl'))) {
    const path = join(dir, name)
    const info = yield* tryFile('stat', path, () => stat(path)).pipe(
      Effect.orElseSucceed(() => null),
    )
    if (!info?.isFile()) continue
    const id = Number(name.slice(0, -'.jsonl'.length))
    files.push({
      path,
      runId: Number.isInteger(id) ? id : null,
      bytes: info.size,
      mtime: info.mtimeMs,
    })
  }
  return files
})

const dueFile = (f: LogFile, days: number | null) =>
  days !== null && f.mtime < Date.now() - days * 86_400_000

/** The lengths in force. */
const retentionOf = Effect.fn('retention.retentionOf')(function* (db: Executor) {
  const [row] = yield* tryDb('retention.settings', () =>
    db.select().from(settings).where(eq(settings.id, 1)),
  )
  return Object.fromEntries(RETENTION_KEYS.map((k) => [k, row?.[k] ?? null])) as Retention
})

const countOf = Effect.fn('retention.countOf')(function* (
  op: string,
  query: () => PromiseLike<{ n: number }[]>,
) {
  return (yield* tryDb(op, query))[0]?.n ?? 0
})

/** How many rows `all` holds, and how many of them `due` lets go: one pass over the table. */
const counts = Effect.fn('retention.counts')(function* (
  db: Executor,
  table: typeof runSteps | typeof runs | typeof cards | typeof alerts,
  all: SQL | undefined,
  due: SQL | undefined,
) {
  const [row] = yield* tryDb('retention.counts', () =>
    db
      .select({
        total: all ? sql<number>`count(*) filter (where ${all})::int` : sql<number>`count(*)::int`,
        due: due ? sql<number>`count(*) filter (where ${due})::int` : sql<number>`0`,
      })
      .from(table),
  )
  return { total: row?.total ?? 0, due: row?.due ?? 0 }
})

/** Done cards the archive length has passed. */
const doneDue = (days: number) =>
  and(
    eq(cards.status, 'done'),
    eq(cards.archived, false),
    isNotNull(cards.done_at),
    older(cards.done_at, days),
  )
/**
 * An unfinished card that a card still on the board waits on. Removing it removes the wait with
 * it, and the waiting card would then be open to agents with no word to anyone: it is kept until
 * a person finishes it, or takes the wait away.
 */
const stillWaitedOn = sql`${cards.status} <> 'done' and exists (
  select 1 from ${cardWaitsOn} w join ${cards} waiter on waiter.id = w.card_id
  where w.waits_on_id = ${cards.id} and waiter.status <> 'done' and not waiter.archived)`
/** Archived cards the removal length has passed. */
const archivedDue = (days: number) =>
  and(
    eq(cards.archived, true),
    isNotNull(cards.archived_at),
    older(cards.archived_at, days),
    sql`not (${stillWaitedOn})`,
  )
/** Finished runs the run length has passed; a running one is never let go. */
const runDue = (days: number) =>
  and(isNotNull(runs.ended_at), sql`${runs.status} <> 'running'`, older(runs.started_at, days))

/** How much of each kind there is, and how much `r` (the lengths in force by default) lets go now. */
const dataSummary = Effect.fn('retention.dataSummary')(function* (
  db: Executor,
  dataDir: string,
  r: Retention,
) {
  const files = yield* logFiles(dataDir)
  const logDays = r.run_log_retention_days
  const kinds: DataKind[] = [
    {
      key: 'run_log_retention_days',
      // the largest table by far, and the one case where two questions beat one pass: each is
      // answered from an index alone (once the daily vacuum has run), not by reading every event
      total: yield* countOf('retention.countEvents', () =>
        db.select({ n: sql<number>`count(*)::int` }).from(runEvents),
      ),
      due:
        logDays === null
          ? 0
          : yield* countOf('retention.countDueEvents', () =>
              db
                .select({ n: sql<number>`count(*)::int` })
                .from(runEvents)
                .where(older(runEvents.created_at, logDays)),
            ),
      bytes: files.reduce((sum, f) => sum + f.bytes, 0),
    },
    {
      key: 'step_output_retention_days',
      ...(yield* counts(
        db,
        runSteps,
        isNotNull(runSteps.output),
        r.step_output_retention_days === null
          ? undefined
          : and(
              isNotNull(runSteps.output),
              older(runSteps.created_at, r.step_output_retention_days),
            ),
      )),
      bytes: null,
    },
    {
      key: 'run_retention_days',
      ...(yield* counts(
        db,
        runs,
        undefined,
        r.run_retention_days === null ? undefined : runDue(r.run_retention_days),
      )),
      bytes: null,
    },
    {
      key: 'done_card_archive_days',
      ...(yield* counts(
        db,
        cards,
        and(eq(cards.status, 'done'), eq(cards.archived, false)),
        r.done_card_archive_days === null ? undefined : doneDue(r.done_card_archive_days),
      )),
      bytes: null,
    },
    {
      key: 'archived_card_retention_days',
      ...(yield* counts(
        db,
        cards,
        eq(cards.archived, true),
        r.archived_card_retention_days === null
          ? undefined
          : archivedDue(r.archived_card_retention_days),
      )),
      bytes: null,
    },
    {
      key: 'alert_retention_days',
      ...(yield* counts(
        db,
        alerts,
        eq(alerts.read, true),
        r.alert_retention_days === null
          ? undefined
          : and(eq(alerts.read, true), older(alerts.created_at, r.alert_retention_days)),
      )),
      bytes: null,
    },
  ]
  return kinds
})

/**
 * Ids a thousand at a time: a first clean-up over a long backlog would otherwise send one
 * statement with more parameters than Postgres takes (65,535), and hold PGlite that much longer.
 */
const CHUNK = 1000
const inChunks = Effect.fn('retention.inChunks')(function* <E>(
  ids: readonly number[],
  each: (chunk: number[]) => Effect.Effect<unknown, E>,
) {
  for (let i = 0; i < ids.length; i += CHUNK) yield* each(ids.slice(i, i + CHUNK))
  return ids.length
})

/** Removes runs, their events and steps and log files; what pointed at them stops pointing. */
const removeRuns = Effect.fn('retention.removeRuns')(
  (db: Executor, dataDir: string, ids: readonly number[]) =>
    inChunks(ids, (chunk) => removeRunChunk(db, dataDir, chunk)),
)

const removeRunChunk = Effect.fn('retention.removeRunChunk')(function* (
  db: Executor,
  dataDir: string,
  ids: number[],
) {
  yield* tryDb('retention.alertsForgetRuns', () =>
    db.update(alerts).set({ run_id: null }).where(inArray(alerts.run_id, ids)),
  )
  yield* tryDb('retention.cardsForgetRuns', () =>
    db.update(cards).set({ claimed_by_run: null }).where(inArray(cards.claimed_by_run, ids)),
  )
  yield* tryDb('retention.schedulesForgetRuns', () =>
    db.update(schedules).set({ last_run_id: null }).where(inArray(schedules.last_run_id, ids)),
  )
  yield* tryDb('retention.deleteRunEvents', () =>
    db.delete(runEvents).where(inArray(runEvents.run_id, ids)),
  )
  yield* tryDb('retention.deleteRunSteps', () =>
    db.delete(runSteps).where(inArray(runSteps.run_id, ids)),
  )
  yield* tryDb('retention.deleteRuns', () => db.delete(runs).where(inArray(runs.id, ids)))
  for (const id of ids) {
    const path = join(runLogDir(dataDir), `${String(id)}.jsonl`)
    yield* tryFile('remove', path, () => rm(path, { force: true })).pipe(Effect.ignore)
  }
})

/**
 * Removes cards with their comments, attachments (their files go with the orphan sweep) and waits; the runs that worked them stay (Stats counts them), no longer pointing at a card.
 */
const removeCards = Effect.fn('retention.removeCards')((db: Executor, ids: readonly number[]) =>
  inChunks(ids, (chunk) => removeCardChunk(db, chunk)),
)

const removeCardChunk = Effect.fn('retention.removeCardChunk')(function* (
  db: Executor,
  ids: number[],
) {
  yield* tryDb('retention.runsForgetCards', () =>
    db.update(runs).set({ card_id: null }).where(inArray(runs.card_id, ids)),
  )
  yield* tryDb('retention.alertsForgetCards', () =>
    db.update(alerts).set({ card_id: null }).where(inArray(alerts.card_id, ids)),
  )
  yield* tryDb('retention.schedulesForgetCards', () =>
    db.update(schedules).set({ last_card_id: null }).where(inArray(schedules.last_card_id, ids)),
  )
  yield* tryDb('retention.deleteWaits', () =>
    db
      .delete(cardWaitsOn)
      .where(or(inArray(cardWaitsOn.card_id, ids), inArray(cardWaitsOn.waits_on_id, ids))),
  )
  yield* tryDb('retention.deleteComments', () =>
    db.delete(comments).where(inArray(comments.card_id, ids)),
  )
  // unlinked, they are orphans: the sweep after removes them and their files
  yield* tryDb('retention.unlinkAttachments', () =>
    db.update(attachments).set({ card_id: null }).where(inArray(attachments.card_id, ids)),
  )
  yield* tryDb('retention.deleteCards', () => db.delete(cards).where(inArray(cards.id, ids)))
})

/** Run events past their length, a batch at a time (indexed by age); how many went. */
const EVENT_BATCH = 5000
const removeOldEvents = Effect.fn('retention.removeOldEvents')(function* (
  db: Executor,
  days: number,
) {
  let gone = 0
  for (;;) {
    const batch = yield* tryDb('retention.deleteOldEvents', () =>
      db
        .delete(runEvents)
        .where(
          inArray(
            runEvents.id,
            db
              .select({ id: runEvents.id })
              .from(runEvents)
              .where(older(runEvents.created_at, days))
              .limit(EVENT_BATCH),
          ),
        )
        .returning({ id: runEvents.id }),
    )
    gone += batch.length
    if (batch.length < EVENT_BATCH) return gone
  }
})

type Housekept = Record<RetentionKey, number>

/**
 * Runs one part of the clean-up. A part that fails is written down and the pass goes on: the
 * parts do not depend on each other, and the vacuum at the end is the only thing that gives
 * PGlite its space back.
 */
type Part = <A, E>(name: string, part: Effect.Effect<A, E>) => Effect.Effect<A | undefined>
const parts = () => {
  const failed: string[] = []
  const part: Part = (name, run) =>
    Effect.catchCause(run, (cause) =>
      Effect.sync(() => {
        failed.push(`${name}: ${explain(cause).message}`)
        return undefined
      }),
    )
  return { part, failed }
}

/** Lets go of what the lengths have passed; says how many of each went. */
const housekeep = Effect.fn('retention.housekeep')(function* (
  db: Executor,
  dataDir: string,
  r: Retention,
  part: Part,
) {
  const done: Housekept = {
    run_log_retention_days: 0,
    step_output_retention_days: 0,
    run_retention_days: 0,
    done_card_archive_days: 0,
    archived_card_retention_days: 0,
    alert_retention_days: 0,
  }
  const doneDays = r.done_card_archive_days
  if (doneDays !== null)
    yield* part(
      'done cards',
      Effect.gen(function* () {
        const archived = yield* tryDb('retention.archiveDoneCards', () =>
          db
            .update(cards)
            .set({ archived: true, archived_at: new Date() })
            .where(doneDue(doneDays))
            .returning({ id: cards.id }),
        )
        done.done_card_archive_days = archived.length
      }),
    )
  const archivedDays = r.archived_card_retention_days
  if (archivedDays !== null)
    yield* part(
      'archived cards',
      Effect.gen(function* () {
        const ids = yield* tryDb('retention.dueArchivedCards', () =>
          db.select({ id: cards.id }).from(cards).where(archivedDue(archivedDays)),
        )
        done.archived_card_retention_days = yield* removeCards(
          db,
          ids.map((c) => c.id),
        )
      }),
    )
  const runDays = r.run_retention_days
  if (runDays !== null)
    yield* part(
      'runs',
      Effect.gen(function* () {
        // a command schedule's times go with the runs' length (they are not counted apart)
        yield* tryDb('retention.deleteOldScheduleRuns', () =>
          db
            .delete(scheduleRuns)
            .where(
              and(
                sql`${scheduleRuns.status} <> 'running'`,
                older(scheduleRuns.started_at, runDays),
              ),
            ),
        )
        const ids = yield* tryDb('retention.dueRuns', () =>
          db.select({ id: runs.id }).from(runs).where(runDue(runDays)),
        )
        done.run_retention_days = yield* removeRuns(
          db,
          dataDir,
          ids.map((x) => x.id),
        )
      }),
    )
  const outputDays = r.step_output_retention_days
  if (outputDays !== null)
    yield* part(
      'step output',
      Effect.gen(function* () {
        const cleared = yield* tryDb('retention.clearStepOutput', () =>
          db
            .update(runSteps)
            .set({ output: null })
            .where(and(isNotNull(runSteps.output), older(runSteps.created_at, outputDays)))
            .returning({ id: runSteps.id }),
        )
        done.step_output_retention_days = cleared.length
        // what a command or URL job printed goes with it (its time stays, for the calendar)
        yield* tryDb('retention.clearScheduleRunOutput', () =>
          db
            .update(scheduleRuns)
            .set({ output: null })
            .where(and(isNotNull(scheduleRuns.output), older(scheduleRuns.started_at, outputDays))),
        )
      }),
    )
  const logDays = r.run_log_retention_days
  if (logDays !== null)
    yield* part(
      'run logs',
      Effect.gen(function* () {
        done.run_log_retention_days = yield* removeOldEvents(db, logDays)
        const stale = (yield* logFiles(dataDir)).filter((f) => dueFile(f, logDays))
        // The row first, then its file: a file that will not go is tried again the next day, where a
        // file gone with its row still naming it would be a link to nothing that no pass repairs.
        yield* inChunks(
          stale.flatMap((f) => (f.runId === null ? [] : [f.runId])),
          (ids) =>
            tryDb('retention.forgetLogPaths', () =>
              db.update(runs).set({ log_path: null }).where(inArray(runs.id, ids)),
            ),
        )
        for (const f of stale)
          yield* tryFile('remove', f.path, () => rm(f.path, { force: true })).pipe(Effect.ignore)
      }),
    )
  const alertDays = r.alert_retention_days
  if (alertDays !== null)
    yield* part(
      'read alerts',
      Effect.gen(function* () {
        const gone = yield* tryDb('retention.deleteReadAlerts', () =>
          db
            .delete(alerts)
            .where(and(eq(alerts.read, true), older(alerts.created_at, alertDays)))
            .returning({ id: alerts.id }),
        )
        done.alert_retention_days = gone.length
      }),
    )
  return done
})

/**
 * A cron job, removed by a person: its runs stay, no longer pointing at it, and a project's rule
 * that started it (a card moved to doing, or to review) is off, not left naming a job that is gone.
 */
export const removeSchedule = Effect.fn('retention.removeSchedule')((db: Executor, id: number) =>
  transaction(db, 'retention.removeSchedule', (tx) =>
    Effect.gen(function* () {
      yield* tryDb('retention.runsForgetSchedule', () =>
        tx.update(runs).set({ schedule_id: null }).where(eq(runs.schedule_id, id)),
      )
      yield* tryDb('retention.doingRuleOff', () =>
        tx.update(projects).set({ doing_schedule: null }).where(eq(projects.doing_schedule, id)),
      )
      yield* tryDb('retention.reviewRuleOff', () =>
        tx.update(projects).set({ review_schedule: null }).where(eq(projects.review_schedule, id)),
      )
      const [gone] = yield* tryDb('retention.deleteSchedule', () =>
        tx.delete(schedules).where(eq(schedules.id, id)).returning(),
      )
      return gone ?? null
    }),
  ),
)

/** A project, removed by a person: its cards, runs, cron jobs, alerts and log files with it. */
export const removeProject = Effect.fn('retention.removeProject')(
  (db: Executor, dataDir: string, id: number) =>
    transaction(db, 'retention.removeProject', (tx) =>
      Effect.gen(function* () {
        const cardIds = (yield* tryDb('retention.projectCards', () =>
          tx.select({ id: cards.id }).from(cards).where(eq(cards.project_id, id)),
        )).map((c) => c.id)
        const runIds = (yield* tryDb('retention.projectRuns', () =>
          tx.select({ id: runs.id }).from(runs).where(eq(runs.project_id, id)),
        )).map((x) => x.id)
        yield* removeRuns(tx, dataDir, runIds)
        yield* tryDb('retention.projectSchedulesForgetCards', () =>
          tx.update(schedules).set({ last_card_id: null }).where(eq(schedules.project_id, id)),
        )
        yield* removeCards(tx, cardIds)
        yield* tryDb('retention.deleteProjectSchedules', () =>
          tx.delete(schedules).where(eq(schedules.project_id, id)),
        )
        yield* tryDb('retention.deleteProjectAlerts', () =>
          tx.delete(alerts).where(eq(alerts.project_id, id)),
        )
        const [gone] = yield* tryDb('retention.deleteProject', () =>
          tx.delete(projects).where(eq(projects.id, id)).returning(),
        )
        return gone ?? null
      }),
    ),
)

/**
 * The daily housekeeping, and Clean now: the lengths in force, then orphan files and OAuth rows.
 * Every part is tried; if any failed, it fails once the rest is done, naming them.
 */
export const cleanUp = Effect.fn('retention.cleanUp')(function* (db: Executor, dataDir: string) {
  const { part, failed } = parts()
  const done = yield* housekeep(db, dataDir, yield* retentionOf(db), part)
  yield* part('orphan files', purgeOrphans(db, join(dataDir, 'files')))
  yield* part('expired OAuth rows', purgeOAuth(db))
  yield* vacuum(db)
  if (failed.length > 0)
    return yield* new Fault({
      what: 'housekeeping did not finish',
      cause: new Error(failed.join('; ')),
    })
  return done
})

/**
 * Hands the space of removed rows back to their tables, and counts the tables again for the
 * planner. A Postgres server does both by itself (autovacuum); PGlite has no background workers,
 * so without this the files only ever grow: 100,000 events removed and 100,000 written took twice
 * the disk. Not `full`: nothing is locked for long, and the space is reused, not given to the OS.
 */
const vacuum = Effect.fn('retention.vacuum')((db: Executor) =>
  // inside a transaction, or a role that may not: the next clean-up tries again
  tryDb('retention.vacuum', () => db.execute(sql`vacuum analyze`)).pipe(Effect.ignore),
)

/** What the lengths in force (or ones being chosen, not saved yet) keep and let go now. */
export const previewRetention = Effect.fn('retention.previewRetention')(function* (
  db: Executor,
  dataDir: string,
  query: Partial<Record<RetentionKey, string>>,
) {
  const r = yield* retentionOf(db)
  // a length being chosen (not saved yet): what it would let go
  for (const k of RETENTION_KEYS) {
    const v = query[k]
    if (v !== undefined) r[k] = v === 'never' ? null : Number(v)
  }
  return { retention: r, kinds: yield* dataSummary(db, dataDir, r) }
})
