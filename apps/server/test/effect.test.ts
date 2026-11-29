import { expect, test } from 'bun:test'
import { Cause, Effect, Exit, Result } from 'effect'

import { fromServicePromise, runService } from '../src/effect/run'
import { invalid } from '../src/services/errors'

test('the service boundary preserves domain refusals and keeps unexpected errors as defects', async () => {
  const refusal = invalid('EMPTY_COMMENT', 'a comment needs a body')
  const outage = new Error('database unavailable')

  const transactionRefusal = fromServicePromise(() => Promise.reject(refusal))
  const transactionDefect = fromServicePromise(() => Promise.reject(outage))
  const refusalExit = await Effect.runPromiseExit(transactionRefusal)
  const defectExit = await Effect.runPromiseExit(transactionDefect)
  if (!Exit.isFailure(refusalExit) || !Exit.isFailure(defectExit))
    throw new Error('both operations should have failed')

  expect(Cause.findError(refusalExit.cause)).toEqual(Result.succeed(refusal))
  expect(Result.isFailure(Cause.findError(defectExit.cause))).toBe(true)
  const [refusalResult, defectResult] = await Promise.allSettled([
    runService(transactionRefusal),
    runService(transactionDefect),
  ])
  if (refusalResult.status !== 'rejected' || defectResult.status !== 'rejected')
    throw new Error('both calls should have rejected')
  expect(refusalResult.reason).toBe(refusal)
  expect(defectResult.reason).toBe(outage)
})
