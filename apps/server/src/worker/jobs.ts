import { tryDb, fromTask, orLog, logged, transaction } from '../effect/run'
import { Effect } from 'effect'
import { and, desc, eq, like, sql, isNull, isNotNull, or, lte } from 'drizzle-orm'

import type { Executor } from '../db'
import { cards, comments, scheduleRuns, schedules } from '../db/schema'
import { addComment, createCards, moveCard } from '../services/cards'
import { nextScheduleRun } from '../services/cron'
import { localTime } from '../services/limits'
import { childEnv, passedSecrets, type WorkerEnv } from './env'
import { redact } from './redact'
import { spawnShell } from './shell'

/*
 * Jobs: the schedules that run a command or fetch a URL. They touch no card and need no agent, so
 * each runs on its own time beside whatever else is going: a backup of half an hour does not hold
 * a ping back. A failure opens a card (or says so on the open one); passing again closes it.
 */

type Schedule = typeof schedules.$inferSelect
type RunStatus = (typeof scheduleRuns.$inferSelect)['status']
type JobProject = { id: number; name: string; repo_path: string | null }

/** A job going now, as Stop and shutdown reach it. */
type JobHandle = {
  tail: () => { text: string; offset: number }
  scheduleId: number
  /** Ends the try going now (SIGTERM, then SIGKILL after 10 s) and gives up the retries. */
  stop: () => void
  /** The same, at once: the process is going away. */
  kill: () => void
}
/** The jobs going now, by the id of their time (`schedule_runs.id`). */
export type Jobs = Map<number, JobHandle>

/** What `schedules.last_result` says from a job's claim until a run of it ends. */
export const JOB_RUNNING = 'running'

/** Who a job's comments are by: the worker, as the board names it. */
const WORKER = 'claude-worker'

const DEFAULT_TIMEOUT_MINUTES = 30
const URL_TIMEOUT_MS = 30_000
const RETRY_DELAY_MS = 5000
/** How much of what a job printed is kept with its time, and how much goes on the card. */
const KEPT_OUTPUT = 2000
const CARD_OUTPUT = 3000
const STILL_FAILING = 'Still failing'

/** How one try ended. */
type Attempt = {
  ok: boolean
  exitCode: number | null
  output: string
  timedOut: boolean
  httpStatus: number | null
  ms: number
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** A time taken for the job, before it starts: the next scan must not see it due again. */
export const claimJob = Effect.fn('jobs.claimJob')(function* (
  env: WorkerEnv,
  schedule: Schedule,
  started: Date,
) {
  const claimed = yield* tryDb('jobs.claimJob', () =>
    env.db
      .update(schedules)
      .set({
        last_run_at: started,
        next_run_at: nextScheduleRun(schedule, started, schedule.next_run_at),
        last_result: JOB_RUNNING,
      })
      .where(
        and(
          eq(schedules.id, schedule.id),
          eq(schedules.enabled, true),
          or(isNotNull(schedules.command), isNotNull(schedules.url)),
          or(isNull(schedules.next_run_at), lte(schedules.next_run_at, started)),
          sql`date_trunc('milliseconds', ${schedules.updated_at}) = ${schedule.updated_at.toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: schedules.id }),
  )
  return claimed.length > 0
})

/** What the history keeps of the schedule itself: it may be renamed, or run something else, later. */
const asItIs = (schedule: Schedule) => ({
  schedule_id: schedule.id,
  schedule_name: schedule.name,
  kind: schedule.url === null ? ('command' as const) : ('url' as const),
})

/** Its last time is still going and it does not overlap: this time is kept as skipped. */
export const skipJob = Effect.fn('jobs.skipJob')(function* (env: WorkerEnv, schedule: Schedule) {
  const now = new Date()
  yield* tryDb('jobs.skipJob', () =>
    env.db.insert(scheduleRuns).values({
      ...asItIs(schedule),
      project_id: schedule.project_id,
      status: 'skipped',
      started_at: now,
      ended_at: now,
      attempts: 0,
      output: 'skipped: the last time was still going',
    }),
  )
  yield* tryDb('jobs.skipJob', () =>
    env.db
      .update(schedules)
      .set({ next_run_at: nextScheduleRun(schedule, now, schedule.next_run_at) })
      .where(eq(schedules.id, schedule.id)),
  )
})

/** `sh -c` in the project's directory, ended at the job's timeout. */
const commandOnce = async (
  env: WorkerEnv,
  schedule: Schedule,
  dir: string,
  variables: Record<string, string>,
  onChunk: (text: string) => void,
  hold: (running: { stop: () => void; kill: () => void }) => void,
): Promise<Attempt> => {
  const began = performance.now()
  const minutes = schedule.timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES
  try {
    const shell = spawnShell({
      sshHost: schedule.ssh_host,
      dockerImage: schedule.docker_image,
      command: schedule.command ?? 'true',
      cwd: dir,
      env: variables,
      timeoutMs: minutes * 60_000,
      secrets: [env.apiToken(), ...passedSecrets()].filter(Boolean),
      onChunk,
    })
    hold(shell)
    const r = await shell.result
    return {
      ok: r.exitCode === 0 && !r.timedOut && !r.stopped,
      exitCode: r.exitCode,
      output: r.output,
      timedOut: r.timedOut,
      httpStatus: null,
      ms: Math.round(performance.now() - began),
    }
  } catch (error) {
    // the directory is gone, or there is no `sh`
    return {
      ok: false,
      exitCode: null,
      output: `could not start: ${messageOf(error)}`,
      timedOut: false,
      httpStatus: null,
      ms: Math.round(performance.now() - began),
    }
  }
}

/** The start of a response body, without reading the rest: a failing page may be megabytes. */
const startOf = async (response: Response, bytes = 16 * 1024) => {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < bytes) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
    }
  } catch {
    // what came before the connection broke is still worth showing
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, bytes))
}

/** One GET of the job's URL: passes on the status expected, else any from 200 to 399. */
const urlOnce = async (
  schedule: Schedule,
  hold: (running: { stop: () => void; kill: () => void }) => void,
): Promise<Attempt> => {
  const began = performance.now()
  const took = () => Math.round(performance.now() - began)
  const stopper = new AbortController()
  const abort = () => {
    stopper.abort()
  }
  hold({ stop: abort, kill: abort })
  const limit = schedule.timeout_minutes ? schedule.timeout_minutes * 60_000 : URL_TIMEOUT_MS
  try {
    const response = await fetch(schedule.url ?? '', {
      redirect: 'follow',
      headers: { 'user-agent': 'kammacron' },
      signal: AbortSignal.any([stopper.signal, AbortSignal.timeout(limit)]),
    })
    const ms = took()
    const { status } = response
    const ok =
      schedule.expect_status === null
        ? status >= 200 && status < 400
        : status === schedule.expect_status
    // a page that fails often says why; one that passes is not read
    const body = ok ? '' : (await startOf(response)).trim().slice(0, 500)
    if (ok) await response.body?.cancel().catch(() => undefined)
    return {
      ok,
      exitCode: ok ? 0 : 1,
      output: `HTTP ${String(status)} in ${String(ms)} ms${body ? `\n\n${body}` : ''}`,
      timedOut: false,
      httpStatus: status,
      ms,
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return {
      ok: false,
      exitCode: null,
      output: timedOut
        ? `no answer in ${String(Math.round(limit / 1000))} s`
        : `no answer: ${messageOf(error)}`,
      timedOut,
      httpStatus: null,
      ms: took(),
    }
  }
}

/** How a time ended, in the few words the list and the calendar show. */
const resultText = (schedule: Schedule, status: RunStatus, last: Attempt) => {
  if (status === 'stopped') return 'stopped'
  if (schedule.url !== null)
    return last.httpStatus === null
      ? last.timedOut
        ? 'timed out'
        : 'no answer'
      : `HTTP ${String(last.httpStatus)} · ${String(last.ms)} ms`
  if (status === 'timed_out')
    return `timed out after ${String(schedule.timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES)} min`
  return last.exitCode === null ? 'could not start' : `exit ${String(last.exitCode)}`
}

/** What failed, in a sentence for the card. */
const failureLine = (schedule: Schedule, last: Attempt) => {
  if (schedule.url !== null)
    return `\`GET ${schedule.url}\` ${last.httpStatus === null ? 'did not answer' : `answered ${String(last.httpStatus)}`}.`
  const command = `\`${schedule.command ?? ''}\``
  if (last.timedOut)
    return `${command} was ended after ${String(schedule.timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES)} minutes.`
  return last.exitCode === null
    ? `${command} could not start.`
    : `${command} failed with exit ${String(last.exitCode)}.`
}

type Settlement = { db: Executor; notify: (title: string, message: string) => void }

/** The card a schedule opened last, while it is still open. */
const openCard = Effect.fn('jobs.openCard')(function* (env: Settlement, cardId: number | null) {
  if (cardId === null) return null
  const [card] = yield* tryDb('jobs.openCard', () =>
    env.db.select().from(cards).where(eq(cards.id, cardId)).for('update'),
  )
  return card && card.status !== 'done' && !card.archived ? card : null
})

/**
 * A failed time: the first opens a card (and tells the person, once); the ones after keep one
 * comment on it up to date (how many in a row, the last output) rather than adding one each time,
 * which on a job every minute was 1440 comments a day. The card it is said on.
 */
const failing = Effect.fn('jobs.failing')(function* (
  env: Settlement,
  project: JobProject,
  schedule: Schedule,
  last: Attempt,
  streak: number,
) {
  const failed = failureLine(schedule, last)
  // Output is whatever a test, a package or a remote host printed. It goes in a comment, which
  // the worker reads as data, never in the body, which it reads as the task.
  const printed = last.output.trim().slice(-CARD_OUTPUT) || '(no output)' // plain text: no fences
  const open = yield* openCard(env, schedule.last_card_id)
  if (open) {
    const body = `${STILL_FAILING}: ${String(streak)} times in a row, last at ${localTime(Date.now())}. ${failed}\n\n${printed}`
    const [rolling] = yield* tryDb('jobs.failing', () =>
      env.db
        .select({ id: comments.id })
        .from(comments)
        .where(
          and(
            eq(comments.card_id, open.id),
            eq(comments.author, WORKER),
            like(comments.body, `${STILL_FAILING}%`),
          ),
        )
        .orderBy(desc(comments.id))
        .limit(1),
    )
    if (rolling)
      yield* tryDb('jobs.failing', () =>
        env.db.update(comments).set({ body }).where(eq(comments.id, rolling.id)),
      )
    else yield* addComment(env.db, open.id, { author: WORKER, body })
    return open.id
  }
  const [created] = yield* createCards(env.db, [
    {
      project_id: project.id,
      title: `${schedule.name} fails`,
      body: `Opened by the schedule "${schedule.name}": make it pass again.\n\n${failed} What it printed is in the comments.`,
      tags: schedule.card_tags,
    },
  ])
  if (!created) return null
  yield* addComment(env.db, created.id, { author: WORKER, body: printed })
  // once, when it starts failing; and without the output, which may hold anything
  env.notify(
    `${schedule.name} fails`,
    `${project.name}: card #${String(created.id)}, ${resultText(schedule, 'failed', last)}`,
  )
  return created.id
})

/**
 * Passing again after failing: said on the card and to the person. A card nobody took (still in
 * To do, not a person's) is done; one being worked or reviewed stays where it is.
 */
const recovered = Effect.fn('jobs.recovered')(function* (
  env: Settlement,
  project: JobProject,
  schedule: Schedule,
  streak: number,
) {
  const times = `${String(streak)} failed time${streak === 1 ? '' : 's'}`
  const open = yield* openCard(env, schedule.last_card_id)
  let cardId = schedule.last_card_id
  if (open) {
    yield* addComment(env.db, open.id, {
      author: WORKER,
      body: `Passing again (${localTime(Date.now())}) after ${times}.`,
    })
    if (open.status === 'todo' && !open.human) {
      yield* moveCard(env.db, open.id, { status: 'done' })
      cardId = null
    }
  }
  env.notify(`${schedule.name} passes again`, `${project.name}: after ${times}`)
  return cardId
})

/** Waits, unless `stopped` comes first. */
const pause = (ms: number, onStop: (wake: () => void) => void) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    onStop(() => {
      clearTimeout(timer)
      resolve()
    })
  })

/** What Stop reaches of a job: the try going now, and the wait before the next. */
type Control = {
  onChunk: (text: string) => void
  halted: boolean
  current: { stop: () => void; kill: () => void } | null
  wakePause: (() => void) | null
}

const NOT_TRIED: Attempt = {
  ok: false,
  exitCode: null,
  output: '',
  timedOut: false,
  httpStatus: null,
  ms: 0,
}

/** The command or the URL, again while it fails and has retries left; the last try and how many. */
const tryJob = Effect.fn('jobs.tryJob')(function* (
  env: WorkerEnv,
  schedule: Schedule,
  dir: string,
  control: Control,
) {
  const hold = (running: { stop: () => void; kill: () => void }) => {
    control.current = running
    if (control.halted) running.stop()
  }
  // asked each time: Stop sets it while a try, or the wait after one, is awaited
  const halted = () => control.halted
  let last = NOT_TRIED
  for (let attempts = 1; ; attempts++) {
    const variables = schedule.url === null ? yield* childEnv(env) : {}
    // asked in the task, with nothing awaited between the answer and the start: a process begun
    // after Stop, or after kammacron has stopped, is one nobody waits for or ends
    const tried = yield* fromTask('running a job', () => {
      if (halted()) return Promise.resolve(null)
      return schedule.url === null
        ? commandOnce(env, schedule, dir, variables, control.onChunk, hold)
        : urlOnce(schedule, hold)
    })
    if (tried === null) return { last, attempts: attempts - 1 }
    last = tried
    control.current = null
    if (last.ok || halted() || attempts > schedule.retries) return { last, attempts }
    yield* fromTask('waiting to retry', () =>
      pause(
        (env.retryDelayMs ?? RETRY_DELAY_MS) *
          (schedule.backoff === 'exponential' ? 2 ** (attempts - 1) : attempts),
        (wake) => {
          control.wakePause = wake
        },
      ),
    )
    control.wakePause = null
  }
})

const statusOf = (last: Attempt, halted: boolean): RunStatus => {
  if (last.ok) return 'succeeded'
  if (halted) return 'stopped'
  return last.timedOut ? 'timed_out' : 'failed'
}

/** What decides how a run ends. */
const DECIDES = [
  'command',
  'url',
  'expect_status',
  'ssh_host',
  'docker_image',
  'timeout_minutes',
  'retries',
] as const

/** What a time's end means for its schedule (`began`: as it was then): the last result, the streak and the card. */
const settle = Effect.fn('jobs.settle')(function* (
  env: WorkerEnv,
  project: JobProject,
  began: Schedule,
  status: RunStatus,
  last: Attempt,
) {
  // Serialize by completion, keeping slow notifications outside the row lock.
  const pending: [string, string][] = []
  yield* transaction(env.db, 'jobs.settle', (db) =>
    Effect.gen(function* () {
      const context: Settlement = {
        db,
        notify: (title, message) => {
          pending.push([title, message])
        },
      }
      // read again: it may have been changed, or removed, while this went
      const [fresh] = yield* tryDb('jobs.lockSchedule', () =>
        db.select().from(schedules).where(eq(schedules.id, began.id)).for('update'),
      )
      if (!fresh) return
      const said = { last_exit_code: last.exitCode, last_result: resultText(began, status, last) }
      if (DECIDES.some((key) => began[key] !== fresh[key])) {
        // It was changed while this went, so this end is the old job's: the history has it, and it
        // neither fails the new one (a streak, a card, a suspension) nor clears it.
        yield* tryDb('jobs.recordOldResult', () =>
          db
            .update(schedules)
            .set(said)
            .where(and(eq(schedules.id, fresh.id), eq(schedules.last_result, JOB_RUNNING))),
        )
        return
      }
      if (status === 'stopped') {
        yield* tryDb('jobs.recordStop', () =>
          db.update(schedules).set(said).where(eq(schedules.id, fresh.id)),
        )
        return
      }
      const streak = last.ok ? 0 : fresh.fail_streak + 1
      let cardId = fresh.last_card_id
      if (!last.ok) cardId = yield* failing(context, project, fresh, last, streak)
      else if (fresh.fail_streak > 0)
        cardId = yield* recovered(context, project, fresh, fresh.fail_streak)
      const suspend =
        fresh.suspend_after_failures !== null && streak >= fresh.suspend_after_failures
      if (suspend || streak === fresh.notify_after_failures)
        pending.push([
          fresh.name + (suspend ? ' suspended' : ' still failing'),
          String(streak) + ' consecutive failures',
        ])
      yield* tryDb('jobs.recordResult', () =>
        db
          .update(schedules)
          .set({
            ...said,
            ...(suspend ? { enabled: false } : {}),
            fail_streak: streak,
            last_card_id: cardId,
          })
          .where(eq(schedules.id, fresh.id)),
      )
    }),
  )
  for (const [title, message] of pending)
    yield* fromTask('sending notification', () => env.notify(title, message))
})

/**
 * One time of a job, already claimed: the command or the URL, tried again while it fails and has
 * retries left; then its time kept with what it printed, and the card that says it fails.
 */
export const runJob = Effect.fn('jobs.runJob')(function* (
  env: WorkerEnv,
  jobs: Jobs,
  project: JobProject,
  schedule: Schedule,
  started: Date,
  onEnd?: (id: number, tail: { text: string; offset: number }) => void,
) {
  const [time] = yield* tryDb('jobs.runJob', () =>
    env.db
      .insert(scheduleRuns)
      .values({ ...asItIs(schedule), project_id: project.id, started_at: started })
      .returning({ id: scheduleRuns.id }),
  )
  if (!time) throw new Error('expected a row back from the database')

  let text = ''
  let offset = 0
  const onChunk = (chunk: string) => {
    text = (text + chunk).slice(-16000)
    offset += chunk.length
  }
  // one claimed as kammacron began to stop is halted from the start: Stop has been round already
  const control: Control = { onChunk, halted: env.stopping, current: null, wakePause: null }
  const end = (how: 'stop' | 'kill') => () => {
    control.halted = true
    control.current?.[how]()
    control.wakePause?.()
  }
  jobs.set(time.id, {
    tail: () => ({ text, offset }),
    scheduleId: schedule.id,
    stop: end('stop'),
    kill: end('kill'),
  })

  const tried = yield* tryJob(env, schedule, project.repo_path ?? '', control).pipe(
    Effect.catchCause((cause) =>
      Effect.succeed({
        attempts: 0,
        last: {
          ...NOT_TRIED,
          output: `kammacron could not run it: ${logged('running a job', cause)}`,
        },
      }),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        jobs.delete(time.id)
        if (offset) onEnd?.(time.id, { text, offset })
      }).pipe(orLog('keeping the last job output')),
    ),
  )
  const status = statusOf(tried.last, control.halted)
  const output = redact(tried.last.output, [env.apiToken(), ...passedSecrets()].filter(Boolean))
  const last = { ...tried.last, output: output.trim() }
  yield* tryDb('jobs.runJob', () =>
    env.db
      .update(scheduleRuns)
      .set({
        status,
        exit_code: last.exitCode,
        ended_at: new Date(),
        output: last.output.slice(-KEPT_OUTPUT) || null,
        attempts: tried.attempts,
        http_status: last.httpStatus,
        duration_ms: last.ms,
      })
      .where(eq(scheduleRuns.id, time.id)),
  )
  yield* settle(env, project, schedule, status, last)
})
