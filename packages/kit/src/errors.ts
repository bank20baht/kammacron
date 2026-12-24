/** Said when the failure has no words of its own. */
const FALLBACK = 'Something went wrong. Try again.'
/** Said when no answer came at all: the request never reached a server. */
const UNREACHABLE = 'The server cannot be reached.'
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/**
 * Where the response body sits: `value` from `unwrap()`, `error` on an `HttpErrorResponse`,
 * `body` on the live client's `LiveMutationError` (whose own `message` is only "the write
 * answered 409").
 */
const BODY_KEYS = ['value', 'error', 'body']

const bodyOf = (error: Record<string, unknown>): Record<string, unknown> => {
  for (const key of BODY_KEYS) {
    const body = error[key]
    if (isRecord(body)) return body
  }
  return error
}

/**
 * `fetch` found no server: it rejects with a `TypeError` that has no status ("Failed to fetch",
 * "Load failed", "NetworkError when attempting to fetch resource", each browser its own words).
 * Read by its words too, so a `TypeError` from a mistake in the page still says what it is.
 */
const unreachable = (error: Record<string, unknown>): boolean => {
  if (error['status'] === 0) return true
  return (
    error instanceof TypeError &&
    error['status'] === undefined &&
    /fetch|network|load failed|connect/i.test(error.message)
  )
}

/** A form the server refused, `{ issues: [{ ref, message }] }`: the first thing wrong with it. */
const firstIssue = (body: Record<string, unknown>): string | null => {
  const issues = body['issues']
  const first: unknown = Array.isArray(issues) ? issues[0] : undefined
  if (!isRecord(first)) return null
  const { ref, message } = first
  return typeof ref === 'string' && typeof message === 'string' ? `${ref}: ${message}` : null
}

/**
 * The sentence to show for a failed API call: the server's `{ message }`, Elysia's validator
 * `{ summary }` or a refused form's first issue, as ngx-eden's `unwrap()`, a resource's
 * `error()` or the live client's refused write carries it. A request that reached no server says
 * so, whichever client made it.
 */
export const describeError = (error: unknown): string => {
  if (!isRecord(error)) return FALLBACK
  if (unreachable(error)) return UNREACHABLE
  const body = bodyOf(error)
  for (const key of ['message', 'summary']) {
    const text = body[key]
    if (typeof text === 'string' && text !== '') return text
  }
  return firstIssue(body) ?? FALLBACK
}
