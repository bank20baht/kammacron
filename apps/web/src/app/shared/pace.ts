/*
 * The weekly pace of apps/server/src/services/limits.ts (`paceAllowance`), for the limits bar.
 * The server cannot import from packages/ (its types are emitted from its own src only), so the
 * sum is kept twice: pace.spec.ts checks the numbers the server's units.test.ts does.
 */

const DAY_MS = 24 * 60 * 60_000

/** The seven-day window's length: Claude's `seven_day`, Codex's `secondary`. */
export const WEEK_MINUTES = 7 * 24 * 60

/**
 * How much of the weekly window may be spent by now: a seventh of the target for each day begun
 * since the window started (the first day's at once), so a day left unspent carries to the next.
 * Null without a reset time.
 */
export const paceAllowance = (
  resetsAt: string | null,
  target: number,
  now = Date.now(),
): number | null => {
  const reset = resetsAt === null ? Number.NaN : Date.parse(resetsAt)
  if (Number.isNaN(reset)) return null
  const start = reset - 7 * DAY_MS
  const days = Math.min(7, Math.max(1, Math.floor((now - start) / DAY_MS) + 1))
  return (target * days) / 7
}
