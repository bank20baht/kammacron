import { randomUUID } from 'node:crypto'

import { DrizzleQueryError } from 'drizzle-orm'
import { Cause, Context, Effect, Exit } from 'effect'

import type { Executor, Tx } from '../db'
import { ServiceError } from '../services/errors'
import { DataError, DbError, Fault, FileError, NetError, ProcessError } from './errors'

/**
 * Where kammacron meets what is not Effect, in both directions.
 *
 * Going in (`tryDb`, `transaction`, `tryFile`, `tryChild`, `tryNet`, `tryParse`, `trySync`,
 * `tryCall`): a promise from
 * the database, the disk, a child process, the network or a library becomes an Effect whose
 * failure has a name (effect/errors.ts) and says what was being done. Nothing else in `src` turns
 * a promise into an Effect, so no failure arrives without a name.
 *
 * Going out (`runService`, `orLog`, `explain`, `logged`): Elysia, a timer and the CLI get a
 * promise back, and a failure nobody handled is written once, with the names of the functions it
 * passed.
 */

/** One query. `op` is the function and what it does there: `cards.insert`, `runs.byId`. */
export const tryDb = <A>(op: string, run: () => PromiseLike<A>): Effect.Effect<A, DbError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new DbError({ op, cause }) })

/** What a transaction's callback throws to roll back: the failure of its body, whole. */
class RolledBack extends Error {
  constructor(readonly failure: Cause.Cause<unknown>) {
    super('rolled back')
  }
}

/**
 * `body` in one transaction (a savepoint, when `db` is one already): committed when it succeeds,
 * rolled back when it fails or is interrupted, and its failure comes out as it was.
 */
export const transaction = <A, E>(
  db: Executor,
  op: string,
  body: (tx: Tx) => Effect.Effect<A, E>,
): Effect.Effect<A, E | DbError> =>
  Effect.gen(function* () {
    // the fiber's context goes in with the body, so its failures keep the trace that led here
    const context = yield* Effect.context()
    const run = Effect.runPromiseExitWith(context)
    return yield* Effect.tryPromise({
      try: (signal): Promise<A> =>
        db.transaction(async (tx) => {
          const exit = await run(body(tx), { signal })
          if (Exit.isSuccess(exit)) return exit.value
          throw new RolledBack(exit.cause)
        }),
      catch: (thrown) => thrown,
    }).pipe(
      Effect.catch((thrown): Effect.Effect<never, E | DbError> =>
        thrown instanceof RolledBack
          ? Effect.failCause(thrown.failure as Cause.Cause<E>)
          : Effect.fail(new DbError({ op, cause: thrown })),
      ),
    )
  })

/** One call on a file or a folder. `op` is the verb: `read`, `write`, `list`, `stat`, `remove`. */
export const tryFile = <A>(
  op: string,
  path: string,
  run: () => PromiseLike<A>,
): Effect.Effect<A, FileError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new FileError({ op, path, cause }) })

/** Starting a program and waiting for it. A non-zero exit is a result, not a failure of this. */
export const tryChild = <A>(
  command: string,
  run: (signal: AbortSignal) => PromiseLike<A>,
): Effect.Effect<A, ProcessError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new ProcessError({ command, cause }) })

/** One request. An HTTP status is a result; no answer at all is the failure. */
export const tryNet = <A>(
  url: string,
  run: (signal: AbortSignal) => PromiseLike<A>,
): Effect.Effect<A, NetError> =>
  Effect.tryPromise({ try: run, catch: (cause) => new NetError({ url, cause }) })

/** Reading a value out of text (JSON, a number, a date) that may not hold one. */
export const tryParse = <A>(what: string, read: () => A): Effect.Effect<A, DataError> =>
  Effect.try({ try: read, catch: (cause) => new DataError({ what, cause }) })

/**
 * A synchronous function that may throw a refusal (a parser, a validator: `parseCron`). The
 * refusal becomes a failure; anything else it throws is a bug, and stays a defect.
 */
export const trySync = <A>(run: () => A): Effect.Effect<A, ServiceError> =>
  Effect.try({ try: run, catch: (thrown) => thrown }).pipe(
    Effect.catch((thrown): Effect.Effect<never, ServiceError> =>
      // `instanceof` leaves the class's `Code` as `any`
      thrown instanceof ServiceError ? Effect.fail(thrown as ServiceError) : Effect.die(thrown),
    ),
  )

/** A library's promise that is none of the above. `what` is the doing: `verifying a token`. */
export const tryCall = <A>(what: string, run: () => PromiseLike<A>): Effect.Effect<A, Fault> =>
  Effect.tryPromise({ try: run, catch: (cause) => new Fault({ what, cause }) })

/** The failure a thrown error came from, for the boundary that reports it. */
const causes = new WeakMap<object, Cause.Cause<unknown>>()

/** The whole failure behind an error `runService` threw; undefined for any other error. */
export const causeOf = (thrown: unknown): Cause.Cause<unknown> | undefined =>
  typeof thrown === 'object' && thrown !== null ? causes.get(thrown) : undefined

/**
 * An Effect as a promise, for Elysia, a timer, a test: the error it rejects with is the one that
 * failed (a `ServiceError`, a `DbError`, what a bug threw), and `causeOf` gives its trace back.
 */
export const runService = async <A, E>(effect: Effect.Effect<A, E>): Promise<A> => {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) return exit.value
  const thrown = Cause.squash(exit.cause)
  if (typeof thrown === 'object' && thrown !== null) causes.set(thrown, exit.cause)
  throw thrown
}

/** The named functions a failure passed, outermost first: `runner.runCard › shell.run`. */
const pathOf = (cause: Cause.Cause<unknown>): string => {
  const [reason] = cause.reasons
  if (!reason) return ''
  const names: string[] = []
  let frame = Context.getOrUndefined(Cause.reasonAnnotations(reason), Cause.StackTrace)
  while (frame) {
    // each function is there twice: where it was called, and where it is written
    if (!frame.name.endsWith(' (definition)')) names.unshift(frame.name)
    frame = frame.parent
  }
  return names.join(' › ')
}

/**
 * Takes the values out of every failed query behind a failure, before it is put into words. Drizzle
 * writes them into its message ("params: …"), and they are whatever was being saved: a cron job's
 * command with a token in it, a prompt, an OAuth grant. The query itself and the driver's own error
 * under it stay, which is what a fault is found with.
 */
const withoutValues = (cause: Cause.Cause<unknown>): Cause.Cause<unknown> => {
  for (const reason of cause.reasons) {
    let at: unknown = Cause.isFailReason(reason)
      ? reason.error
      : Cause.isDieReason(reason)
        ? reason.defect
        : undefined
    for (let depth = 0; depth < 8 && at instanceof Error; depth++) {
      if (at instanceof DrizzleQueryError) {
        const whole = at.message
        const query = `Failed query: ${at.query}`
        // the stack first: it begins with the message, and is what a trace prints
        at.stack = at.stack?.split(whole).join(query) ?? query
        at.message = query
        at.params = []
      }
      at = at.cause
    }
  }
  return cause
}

/**
 * A failure as words: `message` for a person (what failed), `where` for whoever looks for it
 * (the functions it passed), `trace` for the log (all of it, with files and lines).
 */
export const explain = (failure: Cause.Cause<unknown>) => {
  const cause = withoutValues(failure)
  const thrown = Cause.squash(cause)
  return {
    message: thrown instanceof Error ? thrown.message : String(thrown),
    where: pathOf(cause),
    trace: Cause.pretty(cause),
  }
}

/**
 * Writes a failure to stderr (the service's `logs/server.log`), whole and once, under a short
 * `ref`: the same `ref` goes where a person sees the failure, so one search finds the other.
 */
export const logFailure = (what: string, cause: Cause.Cause<unknown>): string => {
  const ref = randomUUID().slice(0, 8)
  console.error(
    `[${new Date().toISOString()}] kammacron: ${what} failed (ref ${ref})\n${Cause.pretty(withoutValues(cause))}`,
  )
  return ref
}

/**
 * For a failure of kammacron's own that is recorded where a person reads it (an alert, a run's
 * `error`): logs it whole, and gives the words to record, ending in the ref. Not for a text that is
 * compared with the last one ("the same failure again"): the ref differs every time, so compare
 * `explain(cause).message` and record this.
 */
export const logged = (what: string, cause: Cause.Cause<unknown>): string => {
  const ref = logFailure(what, cause)
  return `${explain(cause).message} (ref ${ref})`
}

/** For work nobody waits for (a timer's tick): its failure is logged, and it ends without one. */
export const orLog =
  (what: string) =>
  <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A | undefined> =>
    Effect.catchCause(effect, (cause) =>
      Effect.sync(() => {
        logFailure(what, cause)
        return undefined
      }),
    )

/** Join a running task or callback. Keep the original trace when it ran an Effect. */
export const fromTask = <A>(what: string, task: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: task, catch: (error) => error }).pipe(
    Effect.catch((error): Effect.Effect<never, Error> => {
      const cause = causeOf(error)
      if (cause)
        return Effect.failCause(
          Cause.map(cause, (failure) =>
            failure instanceof Error ? failure : new Fault({ what, cause: failure }),
          ),
        )
      return Effect.fail(error instanceof Error ? error : new Fault({ what, cause: error }))
    }),
  )
