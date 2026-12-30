import { cronProblem, cronSummary } from '@20baht/ui/engine'

import type { Translate } from '../core/i18n/i18n.service'

/** A job that runs on a timer, as `GET /api/calendar` lists it. */
export type CronJobLike = {
  every_minutes: number
  next_at: string | null
  off: string | null
  /** A cron schedule's times in the range asked for; then the interval says nothing. */
  times?: string[] | null
  /** A random time's window, in minutes; 0 or absent: none. */
  random_minutes?: number
}

/** Jobs that run this often or more read as one line a day, not a mark per run. */
export const FREQUENT_MINUTES = 120

/** How many of one local day's times are listed. */
const TIMES_PER_DAY = 48

/**
 * When a job runs in `[from, to)`: its next time, then every interval. Nothing for a job that
 * is off or has no next time. At most `TIMES_PER_DAY` of each local day (then on to the next day) and
 * `cap` in all: a job every 5 minutes over a month is 8640 times, and the calendar needs each
 * day's first few (how often, and that the day has runs). A next time already past counts from now.
 */
export const occurrences = (
  job: CronJobLike,
  from: Date,
  to: Date,
  now: Date = new Date(),
  cap = 2000,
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
    if (inDay < TIMES_PER_DAY) {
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

/** What the engine says of an expression it has no sentence for. */
const NO_SENTENCE = cronSummary('1,2 3,4 5,6 7,8 *')

/**
 * A job's times as a sentence, in the engine's words ("Runs on weekdays at 09:00"): what a list
 * of jobs shows in place of `0 9 * * 1-5`. The expression itself when no sentence says it (the
 * engine then only says "a custom schedule") or it is not cron at all.
 */
export const cronWords = (expression: string): string => {
  if (cronProblem(expression)) return expression
  const words = cronSummary(expression)
  return words === NO_SENTENCE ? expression : words
}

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

/**
 * The one time of day an expression names, in minutes from midnight (`30 7 * * 2,4` → 450); null
 * when it names several (every 15 minutes, `0 9,17 * * *`) or is not five fields.
 */
const timeOfDay = (expression: string): number | null => {
  const f = expression.trim().split(/\s+/)
  const [minute = '', hour = ''] = f
  if (f.length !== 5 || !/^\d+$/.test(minute) || !/^\d+$/.test(hour)) return null
  return Number(minute) < 60 && Number(hour) < 24 ? Number(hour) * 60 + Number(minute) : null
}

const DAY_MINUTES = 1440

const clock = (minutes: number) => {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

/**
 * How long a random time's window is, in minutes: from the expression's time of day to `until`
 * (`HH:MM`), over midnight when `until` is the earlier (22:00 until 02:00 is 240). Null when the
 * expression names no one time of day, or `until` is no time.
 */
export const randomMinutesUntil = (expression: string, until: string): number | null => {
  const start = timeOfDay(expression)
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(until.trim())
  if (start === null || !m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return (Number(m[1]) * 60 + Number(m[2]) - start + DAY_MINUTES) % DAY_MINUTES
}

/** The time of day a random time's window ends (`HH:MM`); null when it has none to name. */
export const randomUntil = (expression: string | null, minutes: number): string | null => {
  const start = expression ? timeOfDay(expression) : null
  if (start === null || minutes <= 0 || minutes >= DAY_MINUTES) return null
  return clock((start + minutes) % DAY_MINUTES)
}

/** A job's random time in words (`random, until 13:00`); null when it runs on its times. */
export const describeRandom = (
  t: Translate,
  expression: string | null,
  minutes: number,
): string | null => {
  if (minutes <= 0) return null
  const until = randomUntil(expression, minutes)
  return until
    ? t('calendar.cron.randomUntil', { until })
    : t('calendar.cron.randomWithin', { minutes })
}

/** `every 30 min`, `every 6 h`, `daily`, `every 3 days`, in the locale's words. */
export const every = (t: Translate, minutes: number): string => {
  if (minutes % 1440 === 0) return t('calendar.every.days', { count: minutes / 1440 })
  if (minutes % 60 === 0) return t('calendar.every.hours', { count: minutes / 60 })
  return t('calendar.every.minutes', { count: minutes })
}

/** A day a command or URL job ran on, as `GET /api/calendar` counts it. */
export type CommandDay = {
  schedule_id: number
  project_id: number
  /** The instant the day began for the viewer: the range's start plus whole days. */
  day_start: string | Date
  count: number
  failed: number
}

/** A day on which one job ran often: shown as one line, not a mark each. */
export type RunDay = {
  schedule_id: number
  project_id: number
  day: string
  count: number
  failed: number
}

/** A day with more runs than this is one line; the server sends each time of the quieter days. */
const FEW_RUNS = 6

/**
 * The busy days of the calendar: a job's day with more than `FEW_RUNS` runs, as one summary (how many
 * ran, how many failed). Noon of the day names it, so an hour's clock change inside the range
 * cannot move it to the day before.
 */
export const busyDays = (days: readonly CommandDay[]): RunDay[] =>
  days
    .filter((d) => d.count > FEW_RUNS)
    .map((d) => ({
      schedule_id: d.schedule_id,
      project_id: d.project_id,
      day: dayKey(new Date(new Date(d.day_start).getTime() + 12 * 3_600_000)),
      count: d.count,
      failed: d.failed,
    }))
