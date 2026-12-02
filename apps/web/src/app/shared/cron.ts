import type { Translate } from '../core/i18n/i18n.service'

/** A job that runs on a timer, as `GET /api/calendar` lists it. */
export type CronJobLike = {
  every_minutes: number
  next_at: string | null
  off: string | null
  /** A cron schedule's times in the range asked for; then the interval says nothing. */
  times?: string[] | null
}

/** Jobs that run this often or more read as one line a day, not a mark per run. */
export const FREQUENT_MINUTES = 120

/**
 * When a job runs in `[from, to)`: its next time, then every interval. Nothing for a job that
 * is off or has no next time. At most `perDay` of each local day (then on to the next day) and
 * `cap` in all: a job every 5 minutes over a month is 8640 times, and the calendar needs each
 * day's first few (how often, and that the day has runs). A next time already past counts from now.
 */
export const occurrences = (
  job: CronJobLike,
  from: Date,
  to: Date,
  now: Date = new Date(),
  cap = 2000,
  perDay = 48,
): Date[] => {
  if (job.off !== null) return []
  if (job.times) {
    const listed = job.times.map((t) => new Date(t))
    return listed.filter((d) => d >= from && d < to && d >= now).slice(0, cap)
  }
  if (job.next_at === null || job.every_minutes <= 0) return []
  const step = job.every_minutes * 60_000
  let at = Math.max(new Date(job.next_at).getTime(), now.getTime())
  if (at < from.getTime()) at += Math.ceil((from.getTime() - at) / step) * step
  const out: Date[] = []
  let day = ''
  let inDay = 0
  while (at < to.getTime() && out.length < cap) {
    const key = dayKey(new Date(at))
    if (key !== day) {
      day = key
      inDay = 0
    }
    if (inDay < perDay) {
      out.push(new Date(at))
      inDay++
      at += step
    } else {
      const midnight = new Date(at)
      midnight.setHours(24, 0, 0, 0)
      at += Math.ceil((midnight.getTime() - at) / step) * step
    }
  }
  return out
}

/** How far apart a job's runs are, in minutes: its interval, or the shortest gap of its cron times. */
export const gapMinutes = (job: CronJobLike, times: readonly Date[]): number => {
  if (!job.times) return job.every_minutes
  let gap = Infinity
  for (let i = 1; i < times.length; i++)
    gap = Math.min(gap, ((times[i]?.getTime() ?? 0) - (times[i - 1]?.getTime() ?? 0)) / 60_000)
  return gap
}

/** `YYYY-MM-DD` of a local day. */
export const dayKey = (d: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The local days, `YYYY-MM-DD`, a job runs on in `[from, to)`. */
export const daysWith = (times: Date[]): string[] => [...new Set(times.map(dayKey))]

/**
 * A cron expression in words (every 30 minutes → "every 30 min", nine o'clock each day → "daily
 * at 09:00"); the expression itself when it is none of the plain shapes.
 */
export const describeCron = (t: Translate, expression: string): string => {
  const f = expression.trim().split(/\s+/)
  const [minute = '', hour = '', ...rest] = f
  if (f.length !== 5 || rest.some((x) => x !== '*')) return expression
  const step = /^\*\/(\d+)$/
  if (minute === '*' && hour === '*') return every(t, 1)
  const minutes = step.exec(minute)
  if (minutes && hour === '*') return every(t, Number(minutes[1]))
  if (minute === '0') {
    if (hour === '*') return every(t, 60)
    const hours = step.exec(hour)
    if (hours) return every(t, Number(hours[1]) * 60)
  }
  if (/^\d+$/.test(minute) && /^\d+$/.test(hour) && Number(minute) < 60 && Number(hour) < 24) {
    const pad = (n: string) => n.padStart(2, '0')
    return t('calendar.cron.daily', { time: `${pad(hour)}:${pad(minute)}` })
  }
  return expression
}

/** `every 30 min`, `every 6 h`, `daily`, `every 3 days`, in the locale's words. */
export const every = (t: Translate, minutes: number): string => {
  if (minutes % 1440 === 0) return t('calendar.every.days', { count: minutes / 1440 })
  if (minutes % 60 === 0) return t('calendar.every.hours', { count: minutes / 60 })
  return t('calendar.every.minutes', { count: minutes })
}

/** A time a command schedule ran, as `GET /api/calendar` lists it. */
export type CommandRun = {
  id: number
  schedule_id: number
  project_id: number
  status: 'running' | 'succeeded' | 'failed' | 'stale'
  /** The server's instants: an ISO string over the wire, a Date once the client has read it. */
  started_at: string | Date
  ended_at: string | Date | null
  exit_code: number | null
}

/** A day on which one command ran often: shown as one line, not a mark each. */
export type RunDay = {
  schedule_id: number
  project_id: number
  day: string
  count: number
  failed: number
}

/** A day with more runs than this is folded into one line. */
const FEW_RUNS = 6

/**
 * Command runs for the calendar: a schedule's day with more than `few` runs becomes one summary
 * (how many ran, how many failed), any other day keeps each run as it is.
 */
export const foldCommandRuns = (
  runs: readonly CommandRun[],
  few = FEW_RUNS,
): { days: RunDay[]; each: CommandRun[] } => {
  const groups = new Map<string, CommandRun[]>()
  for (const run of runs) {
    const key = `${String(run.schedule_id)}@${dayKey(new Date(run.started_at))}`
    groups.set(key, [...(groups.get(key) ?? []), run])
  }
  const days: RunDay[] = []
  const each: CommandRun[] = []
  for (const [key, list] of groups) {
    const [first] = list
    if (!first) continue
    if (list.length <= few) each.push(...list)
    else
      days.push({
        schedule_id: first.schedule_id,
        project_id: first.project_id,
        day: key.slice(key.indexOf('@') + 1),
        count: list.length,
        failed: list.filter((r) => r.status === 'failed').length,
      })
  }
  return { days, each }
}
