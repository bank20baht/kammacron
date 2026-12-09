import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'

import type { Executor } from '../db'
import { settings, type AgentQuota, type Leftover } from '../db/schema'

/**
 * How much of each agent's usage limits is spent: Claude's from the `rate_limit_event` its
 * stream-json carries (kept from kammacron's last Claude run), Codex's from the `rate_limits` its
 * own session files keep (any Codex session on this machine, the person's own too). Neither is a
 * documented interface: what does not read as expected is left out, never an error.
 */

/** One usage window: how long it is, how much of it is spent (0 to 1), and when it starts over. */
export type LimitWindow = {
  key: string
  minutes: number
  used: number
  resets_at: string | null
}

/** What `GET /api/limits` says of one agent; null for a CLI this machine has not. */
export type AgentLimits = {
  windows: LimitWindow[]
  /** The plan, when the agent says it (Codex does; Claude's stream does not). */
  plan: string | null
  /** When these numbers were read; null: none yet. */
  as_of: string | null
  /** Claude's: the run they came from. */
  run_id: number | null
}

/** Claude's windows, by the names its `unifiedWindows` uses. */
const CLAUDE_WINDOWS: Record<string, number> = { five_hour: 5 * 60, seven_day: 7 * 24 * 60 }

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Unix seconds as ISO time. */
const fromSeconds = (v: unknown) => {
  const n = num(v)
  return n === null ? null : new Date(n * 1000).toISOString()
}

/** The windows of a `rate_limit_event`'s `rate_limit_info`; none when it reads otherwise. */
export const claudeWindows = (info: unknown): LimitWindow[] =>
  Object.entries(record(record(info)['unifiedWindows'])).flatMap(([key, value]) => {
    const w = record(value)
    const used = num(w['utilization'])
    const minutes = CLAUDE_WINDOWS[key]
    if (used === null || minutes === undefined) return []
    return [{ key, minutes, used, resets_at: fromSeconds(w['resetsAt']) }]
  })

/** Keeps the windows of a Claude run's last `rate_limit_event`. */
export const recordClaudeLimits = async (db: Executor, runId: number, info: unknown) => {
  const windows = claudeWindows(info)
  if (!windows.length) return
  await db
    .update(settings)
    .set({ claude_limits: { windows, run_id: runId, at: new Date().toISOString() } })
    .where(eq(settings.id, 1))
}

/** Claude's windows as the last run left them. */
export const claudeLimits = async (db: Executor): Promise<AgentLimits> => {
  const [row] = await db.select({ limits: settings.claude_limits }).from(settings)
  const kept = record(row?.limits)
  return {
    windows: Array.isArray(kept['windows']) ? (kept['windows'] as LimitWindow[]) : [],
    plan: null,
    as_of: typeof kept['at'] === 'string' ? kept['at'] : null,
    run_id: num(kept['run_id']),
  }
}

/** A Codex `rate_limits` object as windows: `primary` and `secondary`, each a length and a percent. */
const codexWindows = (limits: unknown): LimitWindow[] =>
  (['primary', 'secondary'] as const).flatMap((key) => {
    const w = record(record(limits)[key])
    const used = num(w['used_percent'])
    const minutes = num(w['window_minutes'])
    if (used === null || minutes === null) return []
    return [{ key, minutes, used: used / 100, resets_at: fromSeconds(w['resets_at']) }]
  })

/** The `rate_limits` object anywhere in a session line (Codex nests it in its token counts). */
const findLimits = (v: unknown, depth = 0): unknown => {
  if (depth > 6 || !v || typeof v !== 'object') return null
  const r = record(v)
  if ('rate_limits' in r && r['rate_limits']) return r['rate_limits']
  for (const value of Object.values(r)) {
    const found = findLimits(value, depth + 1)
    if (found) return found
  }
  return null
}

/** The last bytes of a file: a session's newest lines are at its end. */
export const tail = async (path: string, bytes = 512 * 1024) => {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const start = Math.max(0, size - bytes)
    const buffer = Buffer.alloc(size - start)
    await file.read(buffer, 0, buffer.length, start)
    return buffer.toString('utf8')
  } finally {
    await file.close()
  }
}

/** Folders' entries, newest name first (`sessions/YYYY/MM/DD`), or none when it is missing. */
const newestFirst = async (dir: string) =>
  (await readdir(dir).catch(() => [] as string[])).sort().reverse()

/** The session files of the newest days, newest written first. */
export const recentSessions = async (root: string) => {
  const files: { path: string; mtime: number }[] = []
  for (const year of (await newestFirst(root)).slice(0, 1))
    for (const month of (await newestFirst(join(root, year))).slice(0, 2))
      for (const day of (await newestFirst(join(root, year, month))).slice(0, 3))
        for (const name of await newestFirst(join(root, year, month, day)))
          if (name.endsWith('.jsonl')) {
            const path = join(root, year, month, day, name)
            files.push({ path, mtime: (await stat(path)).mtimeMs })
          }
  return files.sort((a, b) => b.mtime - a.mtime)
}

/** A session line's limits, when it holds `rate_limits` that read as windows. */
const limitsOfLine = (line: string, fileTime: number): AgentLimits | null => {
  if (!line.includes('"rate_limits"')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  const limits = findLimits(parsed)
  const windows = codexWindows(limits)
  if (!windows.length) return null
  const plan = record(limits)['plan_type']
  const at = record(parsed)['timestamp']
  return {
    windows,
    plan: typeof plan === 'string' ? plan : null,
    as_of: typeof at === 'string' ? at : new Date(fileTime).toISOString(),
    run_id: null,
  }
}

/** Codex's windows from its newest session file that has them. */
export const codexLimits = async (): Promise<AgentLimits> => {
  const home = process.env['CODEX_HOME'] ?? join(homedir(), '.codex')
  for (const file of (await recentSessions(join(home, 'sessions'))).slice(0, 5)) {
    for (const line of (await tail(file.path)).split('\n').reverse()) {
      const found = limitsOfLine(line, file.mtime)
      if (found) return found
    }
  }
  return { windows: [], plan: null, as_of: null, run_id: null }
}

const DAY_MS = 24 * 60 * 60_000
const WEEK_MINUTES = 7 * 24 * 60

/** A window's reset as ms; null when it has none or it does not read as a time. */
const resetMs = (w: LimitWindow) => {
  const at = w.resets_at === null ? NaN : Date.parse(w.resets_at)
  return Number.isNaN(at) ? null : at
}

/** The seven-day window: Claude's `seven_day`, Codex's `secondary`. */
export const weeklyWindow = (windows: readonly LimitWindow[]) =>
  windows.find((w) => w.minutes === WEEK_MINUTES) ?? null

/**
 * How much of the weekly window may be spent by now: a seventh of the target for each day begun
 * since the window started (the first day's at once), so a day left unspent carries to the next.
 * apps/web keeps the same sum for the limits bar (shared/pace.ts). Null without a reset time.
 */
export const paceAllowance = (w: LimitWindow, target: number, now = Date.now()) => {
  const reset = resetMs(w)
  if (reset === null) return null
  const start = reset - 7 * DAY_MS
  const days = Math.min(7, Math.max(1, Math.floor((now - start) / DAY_MS) + 1))
  return (target * days) / 7
}

const percent = (n: number) => `${String(Math.round(n * 100))}%`

/** Why an agent's runs wait for its weekly pace; null while it is off or within it. */
export const paceHeld = (
  agent: 'claude' | 'codex',
  windows: readonly LimitWindow[],
  quota: AgentQuota | undefined,
  now = Date.now(),
) => {
  if (!quota?.enabled) return null
  const w = weeklyWindow(windows)
  const reset = w && resetMs(w)
  // a window that has reset is a new week: what it said of the last one is no reason to wait
  if (!w || reset === null || reset <= now) return null
  const allowed = paceAllowance(w, quota.weekly_target, now)
  if (allowed === null || w.used < allowed) return null
  return `${agent} weekly pace: ${percent(w.used)} used, ${percent(allowed)} allowed so far`
}

/** When a spent window starts over: the latest reset of those used up; null when none is. */
export const resumeAt = (windows: readonly LimitWindow[], now = Date.now()) => {
  const resets = windows.flatMap((w) => {
    const reset = resetMs(w)
    return w.used >= 1 && reset !== null && reset > now ? [reset] : []
  })
  return resets.length ? Math.max(...resets) : null
}

/** A time as the app shows it, local: 2026-11-25 23:51 ('sv-SE' writes it so). */
export const localTime = (ms: number) => new Date(ms).toLocaleString('sv-SE').slice(0, 16)

/** Why an agent waits for a window it used up to start over; null while every window has room. */
const spentHeld = (
  agent: 'claude' | 'codex',
  windows: readonly LimitWindow[],
  now = Date.now(),
) => {
  const until = resumeAt(windows, now)
  return until === null ? null : `${agent} usage limit reached, until ${localTime(until)}`
}

/**
 * Why the agent's runs wait: Codex for a window its files say is used up (by kammacron's runs or
 * the person's own), and either for the weekly pace the person set; null when they need not.
 * Claude's spent windows hold it in the worker (`env.claude.hold`), where Run now can lift them.
 */
export const quotaHeld = async (db: Executor, agent: 'claude' | 'codex', now = Date.now()) => {
  const [row] = await db.select({ quota: settings.quota }).from(settings)
  const quota = row?.quota?.[agent]
  if (agent === 'codex') {
    const limits = await codexLimits()
    return spentHeld(agent, limits.windows, now) ?? paceHeld(agent, limits.windows, quota, now)
  }
  if (!quota?.enabled) return null
  return paceHeld(agent, (await claudeLimits(db)).windows, quota, now)
}

/** A window's name in a message: the 5-hour, the weekly. */
const windowName = (w: LimitWindow) =>
  w.minutes === WEEK_MINUTES ? 'weekly' : `${String(Math.round(w.minutes / 60))}-hour`

/** The window a leftover job watches: the agent's shortest (its 5-hour one), or its weekly one. */
const watched = (windows: readonly LimitWindow[], which: Leftover['window']) =>
  which === 'week'
    ? weeklyWindow(windows)
    : ([...windows]
        .filter((w) => w.minutes < WEEK_MINUTES)
        .sort((a, b) => a.minutes - b.minutes)[0] ?? null)

/**
 * Why a leftover job does not run now; null when its window has at least `left` unspent and
 * resets within `within_minutes`, so what it runs spends usage that would otherwise go unused.
 */
const leftoverWaits = (
  agent: 'claude' | 'codex',
  windows: readonly LimitWindow[],
  leftover: Leftover,
  now = Date.now(),
) => {
  const w = watched(windows, leftover.window)
  const reset = w && resetMs(w)
  const name = leftover.window === 'week' ? 'weekly' : '5-hour'
  if (!w || reset === null) return `no reading of ${agent}'s ${name} window yet`
  const of = `${agent}'s ${windowName(w)} window`
  if (reset <= now) return `${of} has reset; a new one starts with use`
  const left = Math.max(0, 1 - w.used)
  if (left < leftover.left)
    return `${of}: ${percent(left)} left, less than ${percent(leftover.left)}`
  if (reset - now > leftover.within_minutes * 60_000)
    return `${of}: ${percent(left)} left until ${localTime(reset)}, not yet within ${String(leftover.within_minutes)} min`
  return null
}

/** The same, read from the agent's windows as they are now. */
export const leftoverHeld = async (
  db: Executor,
  agent: 'claude' | 'codex',
  leftover: Leftover,
  now = Date.now(),
) =>
  leftoverWaits(
    agent,
    (agent === 'claude' ? await claudeLimits(db) : await codexLimits()).windows,
    leftover,
    now,
  )
