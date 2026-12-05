/** One time a command or URL job ran, as `GET /api/schedules/:id/runs` lists it (newest first). */
export type JobRun = {
  id: number
  status: 'running' | 'succeeded' | 'failed' | 'timed_out' | 'stopped' | 'skipped' | 'stale'
  /** The server's instants: an ISO string over the wire, a Date once the client has read it. */
  started_at: string | Date
  ended_at: string | Date | null
  exit_code: number | null
  output: string | null
  attempts: number
  http_status: number | null
  duration_ms: number | null
}

/** A time that ran to an end of its own: passed, failed or timed out. */
const judged = (r: JobRun) =>
  r.status === 'succeeded' || r.status === 'failed' || r.status === 'timed_out'

/** `840 ms`, `3.2 s`, `4 min 5 s`. */
export const durationText = (ms: number): string => {
  if (ms < 1000) return `${String(Math.round(ms))} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const seconds = Math.round(ms / 1000)
  return `${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`
}

/**
 * How the listed times went: how many passed of those that ran to an end, and how long they took
 * (the middle one, so one slow time does not pass for the usual). Null when none has ended yet.
 */
export const historyStats = (runs: readonly JobRun[]) => {
  const ended = runs.filter(judged)
  if (ended.length === 0) return null
  const passed = ended.filter((r) => r.status === 'succeeded').length
  const took = ended
    .flatMap((r) => (r.duration_ms === null ? [] : [r.duration_ms]))
    .sort((a, b) => a - b)
  return {
    total: ended.length,
    passed,
    rate: Math.round((passed / ended.length) * 100),
    min: took[0] ?? 0,
    median: took[Math.floor(took.length / 2)] ?? 0,
    max: took.at(-1) ?? 0,
  }
}

/**
 * How long each time took as a line in a 100 by 30 box, oldest on the left, with a dot on each
 * time that failed. Null with fewer than two times: a line needs two points.
 */
export const sparkline = (runs: readonly JobRun[]) => {
  const timed = runs.filter((r) => judged(r) && r.duration_ms !== null).reverse()
  if (timed.length < 2) return null
  const top = Math.max(...timed.map((r) => r.duration_ms ?? 0), 1)
  const at = (r: JobRun, i: number) => ({
    x: Number(((i / (timed.length - 1)) * 100).toFixed(2)),
    // a little air above and below, so the line is not cut at the box
    y: Number((28 - ((r.duration_ms ?? 0) / top) * 26).toFixed(2)),
  })
  const points = timed.map(at)
  return {
    count: timed.length,
    points: points.map((p) => `${String(p.x)},${String(p.y)}`).join(' '),
    failed: points.filter((_, i) => timed[i]?.status !== 'succeeded'),
  }
}
