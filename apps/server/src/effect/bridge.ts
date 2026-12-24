import { Effect } from 'effect'

import { ServiceError } from '../services/errors'
import { runService } from './run'

/**
 * TEMPORARY, while the server moves from async functions to Effects one file at a time. A call
 * through one of these works whether the function called is still async or is an Effect by now,
 * so a file can be moved without touching the files that call it. This file is deleted when the
 * move is done: nothing new should use it.
 */

/** For an async caller: `await dual(callee(args))`. */
export const dual = <A>(value: PromiseLike<A> | Effect.Effect<A, unknown>): Promise<A> =>
  Effect.isEffect(value) ? runService(value) : Promise.resolve(value)

/** For a caller that is an Effect already: `yield* lift(() => callee(args))`. */
export const lift = <A, E = never>(
  call: () => PromiseLike<A> | Effect.Effect<A, E>,
): Effect.Effect<A, E | ServiceError> =>
  Effect.suspend((): Effect.Effect<A, E | ServiceError> => {
    const value = call()
    if (Effect.isEffect(value)) return value
    return Effect.tryPromise({ try: () => value, catch: (thrown) => thrown }).pipe(
      // a refusal stays a failure; anything else an async function threw has no name yet
      Effect.catch((thrown) =>
        thrown instanceof ServiceError ? Effect.fail(thrown) : Effect.die(thrown),
      ),
    )
  })
