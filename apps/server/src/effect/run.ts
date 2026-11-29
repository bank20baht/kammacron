import { Cause, Effect, Exit } from 'effect'

import { ServiceError } from '../services/errors'

const isServiceError = (error: unknown): error is ServiceError => error instanceof ServiceError

/** Keep a Promise-based operation (such as a Drizzle transaction) intact at the Effect boundary. */
export const fromServicePromise = <A>(run: () => PromiseLike<A>): Effect.Effect<A, ServiceError> =>
  Effect.tryPromise({ try: run, catch: (error) => error }).pipe(
    Effect.catch((error) => (isServiceError(error) ? Effect.fail(error) : Effect.die(error))),
  )

/** Elysia and Promise callers receive the original error, with the existing HTTP hook handling it. */
export const runService = async <A, E>(effect: Effect.Effect<A, E>): Promise<A> => {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) return exit.value
  throw Cause.squash(exit.cause)
}
