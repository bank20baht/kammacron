import { invalid } from './errors'

/**
 * Five-field cron (`minute hour day-of-month month day-of-week`), in the server's local time.
 * Each field takes `*`, numbers, `a-b` ranges, `,` lists and `/n` steps; day-of-week is 0-7
 * (0 and 7 are Sunday), and months and days of the week also go by name (`JAN`, `MON-FRI`).
 * `@hourly`, `@daily`, `@weekly`, `@monthly` and `@yearly` are short for theirs.
 *
 * The two day fields are read as Vixie cron reads them: when both are restricted, a day matching
 * either one runs (`0 0 1 * 1`: the 1st, or a Monday). A field that starts with `*` is not a
 * restriction of that kind, so with one (a stepped day of month with `MON-FRI`) both must match:
 * the weekdays that are also every other day of the month, never a Sunday.
 */
type Cron = {
  minute: Set<number>
  hour: Set<number>
  dom: Set<number>
  month: Set<number>
  dow: Set<number>
  /** The field is `*` alone: every day. */
  domAny: boolean
  dowAny: boolean
  /** The field starts with `*` (alone or stepped): the other day field then narrows it, not widens. */
  domStar: boolean
  dowStar: boolean
  /** `*` in its minute or hour: it goes by the clock, so it runs in an hour the clock repeats too. */
  wild: boolean
}

const MACROS: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
}

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 },
] as const

const bad = (expr: string, why: string) => invalid('BAD_CRON', `"${expr}": ${why}`)

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/** The names a field also takes, each with its number. */
const NAMES: Partial<Record<Spec['name'], ReadonlyMap<string, number>>> = {
  month: new Map(MONTHS.map((name, i) => [name, i + 1])),
  'day of week': new Map(DAYS.map((name, i) => [name, i])),
}

type Spec = (typeof FIELDS)[number]

const toInt = (expr: string, text: string, field: Spec['name']) => {
  const named = NAMES[field]?.get(text.toLowerCase())
  if (named !== undefined) return named
  if (!/^\d+$/.test(text)) throw bad(expr, `${field}: "${text}" is not a number`)
  return Number(text)
}

/** `*`, `a` or `a-b` as `[lo, hi]`; a lone `a` with a step runs to the field's end (`5/15`). */
const bounds = (expr: string, range: string, stepped: boolean, spec: Spec): [number, number] => {
  if (range === '*') return [spec.min, spec.max]
  if (range.split('-').length > 2) throw bad(expr, 'too many range separators')
  const [a = '', b] = range.split('-')
  const lo = toInt(expr, a, spec.name)
  if (b !== undefined) return [lo, toInt(expr, b, spec.name)]
  return [lo, stepped ? spec.max : lo]
}

const parseField = (expr: string, text: string, spec: Spec) => {
  const out = new Set<number>()
  for (const part of text.split(',')) {
    if (part.split('/').length > 2) throw bad(expr, 'too many step separators')
    const [range = '', stepText] = part.split('/')
    if (stepText !== undefined && !/^\d+$/.test(stepText))
      throw bad(expr, 'a step must be a number')
    const step = stepText === undefined ? 1 : toInt(expr, stepText, spec.name)
    if (step < 1) throw bad(expr, `${spec.name}: a step must be 1 or more`)
    const [lo, hi] = bounds(expr, range, stepText !== undefined, spec)
    if (lo < spec.min || hi > spec.max || lo > hi)
      throw bad(expr, `${spec.name}: "${part}" is outside ${String(spec.min)}-${String(spec.max)}`)
    for (let v = lo; v <= hi; v += step) out.add(v)
  }
  return out
}

export const parseCron = (expression: string): Cron => {
  const expr = expression.trim()
  const parts = (MACROS[expr.toLowerCase()] ?? expr).split(/\s+/)
  if (parts.length !== 5)
    throw bad(expr, 'needs 5 fields: minute hour day-of-month month day-of-week')
  const [minute, hour, dom, month, dow] = FIELDS.map((spec, i) =>
    parseField(expr, parts[i] ?? '', spec),
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>]
  if (dow.has(7)) dow.add(0)
  return {
    minute,
    hour,
    dom,
    month,
    dow,
    domAny: parts[2] === '*',
    dowAny: parts[4] === '*',
    domStar: parts[2]?.startsWith('*') ?? false,
    dowStar: parts[4]?.startsWith('*') ?? false,
    wild: (parts[0]?.startsWith('*') ?? false) || (parts[1]?.startsWith('*') ?? false),
  }
}

/*
 * Times are found on a wall clock: a Date whose UTC fields are the clock's reading in the zone
 * (the server's own, or the IANA zone a schedule names), so one search serves both.
 */

const formats = new Map<string, Intl.DateTimeFormat>()
const formatOf = (zone: string) => {
  let format = formats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formats.set(zone, format)
  }
  return format
}

/** Whether Intl knows the zone (`Asia/Bangkok`, `UTC`). */
export const knownTimezone = (zone: string) => {
  try {
    formatOf(zone)
    return true
  } catch {
    return false
  }
}

/** How far the zone's clock is ahead of UTC at an instant, in ms. */
const zoneOffset = (instant: number, zone: string) => {
  const part: Record<string, number> = {}
  for (const { type, value } of formatOf(zone).formatToParts(instant)) part[type] = Number(value)
  const wall = Date.UTC(
    part['year'] ?? 0,
    (part['month'] ?? 1) - 1,
    part['day'] ?? 1,
    part['hour'] ?? 0,
    part['minute'] ?? 0,
    part['second'] ?? 0,
  )
  return wall - Math.floor(instant / 1000) * 1000
}

/** The same of the clock a job goes by: the zone it names, or the server's own. */
const offsetAt = (instant: number, zone: string | null) =>
  zone ? zoneOffset(instant, zone) : -new Date(instant).getTimezoneOffset() * 60_000

const toWall = (at: Date, zone: string | null) =>
  new Date(at.getTime() + offsetAt(at.getTime(), zone))

const DAY = 86_400_000

/**
 * The instant a wall clock reads this. A time a clock change skips is the one after the change;
 * a time it repeats is the first of the two, in every zone (and so is the server's own, by the
 * rule `new Date(y, m, d, h, min)` follows).
 */
const fromWall = (wall: Date, zone: string | null) => {
  if (!zone)
    return new Date(
      wall.getUTCFullYear(),
      wall.getUTCMonth(),
      wall.getUTCDate(),
      wall.getUTCHours(),
      wall.getUTCMinutes(),
    )
  // the clock is on one of these two near this reading: a day before it, and a day after
  const instants = [-DAY, DAY].map(
    (aside) => wall.getTime() - zoneOffset(wall.getTime() + aside, zone),
  )
  const reads = instants.filter((at) => at + zoneOffset(at, zone) === wall.getTime())
  return new Date(reads.length > 0 ? Math.min(...reads) : Math.max(...instants))
}

const dayMatches = (c: Cron, d: Date) => {
  const byDom = c.dom.has(d.getUTCDate())
  const byDow = c.dow.has(d.getUTCDay())
  return c.domStar || c.dowStar ? byDom && byDow : byDom || byDow
}

/** The wall-clock minute after this one, on the minute. */
const minuteAfter = (wall: Date) => {
  const next = new Date(wall)
  next.setUTCSeconds(0, 0)
  next.setUTCMinutes(next.getUTCMinutes() + 1)
  return next
}

/**
 * The first wall-clock minute from `start` to `limit` that the expression names and `take` turns
 * into an instant (null from it: look further on); null if there is none.
 */
const walk = (c: Cron, start: Date, limit: number, take: (wall: Date) => Date | null) => {
  const at = new Date(start)
  while (at.getTime() <= limit) {
    if (!c.month.has(at.getUTCMonth() + 1)) {
      at.setUTCMonth(at.getUTCMonth() + 1, 1)
      at.setUTCHours(0, 0, 0, 0)
    } else if (!dayMatches(c, at)) {
      at.setUTCDate(at.getUTCDate() + 1)
      at.setUTCHours(0, 0, 0, 0)
    } else if (!c.hour.has(at.getUTCHours())) {
      at.setUTCHours(at.getUTCHours() + 1, 0, 0, 0)
    } else if (!c.minute.has(at.getUTCMinutes())) {
      at.setUTCMinutes(at.getUTCMinutes() + 1, 0, 0)
    } else {
      const found = take(at)
      if (found) return found
      at.setUTCMinutes(at.getUTCMinutes() + 1, 0, 0)
    }
  }
  return null
}

/**
 * The first minute after `from` (strictly) that the expression names, read in `zone` (the
 * server's own when null); null if none in 5 years.
 *
 * In the hour a clock change repeats, a job at a fixed time (`30 1 * * *`) runs once, at the first
 * 01:30. A job with `*` in its minute or hour (every 30 minutes) goes by the clock and runs through
 * both readings of the hour, so it is never 90 minutes between two runs.
 */
export const nextCron = (
  expression: string,
  from: Date = new Date(),
  zone: string | null = null,
): Date | null => {
  const c = parseCron(expression)
  const start = minuteAfter(toWall(from, zone))
  const ahead = offsetAt(from.getTime(), zone)
  const usual = walk(c, start, start.getTime() + 5 * 366 * 86_400_000, (wall) => {
    const found = fromWall(wall, zone)
    if (found.getTime() > from.getTime()) return found
    // The repeated hour, and `from` is in its second reading: this minute's first reading is
    // behind it. Its second is ahead, for a job that goes by the clock.
    if (!c.wild) return null
    const second = new Date(wall.getTime() - ahead)
    return second.getTime() > from.getTime() && offsetAt(second.getTime(), zone) === ahead
      ? second
      : null
  })
  if (!c.wild || !usual) return usual
  // The clock goes back between `from` and that time: the minutes it repeats read earlier than
  // where the walk began, so it passed them by. Walk them on the clock as it reads after the change.
  const after = offsetAt(usual.getTime(), zone)
  if (after >= ahead) return usual
  const repeated = walk(
    c,
    minuteAfter(new Date(from.getTime() + after)),
    usual.getTime() + after,
    (wall) => {
      const found = new Date(wall.getTime() - after)
      return found.getTime() > from.getTime() && offsetAt(found.getTime(), zone) === after
        ? found
        : null
    },
  )
  return repeated && repeated < usual ? repeated : usual
}

/**
 * The times the expression names in `[from, to)`: at most `perDay` of each (local) day, then on
 * to the next day, and at most `cap` in all. A job every 5 minutes over a month is 8640 times;
 * a calendar needs each day's first few (to see how often, and that the day has runs), not all.
 */
export const cronTimes = (
  expression: string,
  from: Date,
  to: Date,
  cap = 2000,
  perDay = 48,
  zone: string | null = null,
): Date[] => {
  const out: Date[] = []
  let day = ''
  let inDay = 0
  let at = nextCron(expression, new Date(from.getTime() - 60_000), zone)
  while (at && at < to && out.length < cap) {
    const key = at.toDateString()
    if (key !== day) {
      day = key
      inDay = 0
    }
    if (inDay < perDay) {
      out.push(at)
      inDay++
      at = nextCron(expression, at, zone)
    } else {
      const midnight = new Date(at)
      midnight.setHours(24, 0, 0, 0)
      at = nextCron(expression, new Date(midnight.getTime() - 60_000), zone)
    }
  }
  return out
}

/** When a schedule runs, as far as its next time needs. */
type Timed = {
  cron: string | null
  interval_minutes: number
  timezone?: string | null
  random_minutes?: number
}

const MINUTE = 60_000

/**
 * A minute of the window `start` opens, not before `notBefore`, each as likely as the next; null
 * when the window is over by then. The window ends `random_minutes` on, or a minute before the
 * expression's next time when that comes sooner: every window has one run, and no two overlap.
 */
const randomIn = (
  cron: string,
  schedule: Timed,
  start: Date,
  notBefore: number,
  random: () => number,
): Date | null => {
  const following = nextCron(cron, start, schedule.timezone ?? null)
  const room = following ? following.getTime() - start.getTime() - MINUTE : Infinity
  const length = Math.max(0, Math.min((schedule.random_minutes ?? 0) * MINUTE, room))
  const first = Math.max(start.getTime(), Math.ceil(notBefore / MINUTE) * MINUTE)
  const minutes = Math.floor((start.getTime() + length - first) / MINUTE)
  if (minutes < 0) return null
  // random() is below 1; the min is for one that is not
  return new Date(first + Math.min(minutes, Math.floor(random() * (minutes + 1))) * MINUTE)
}

/**
 * When a schedule runs next: its cron expression's next time after `from`, or its interval on.
 * With `random_minutes`, a minute picked from the window that time opens.
 * An interval counts from the time it was `due`, while that is less than an interval ago, so a
 * job every 10 minutes that starts a second late each time does not drift.
 */
export const nextScheduleRun = (
  schedule: Timed,
  from: Date = new Date(),
  due: Date | null = null,
  random: () => number = Math.random,
): Date => {
  const timed = schedule.cron ? nextCron(schedule.cron, from, schedule.timezone ?? null) : null
  if (timed && schedule.cron && (schedule.random_minutes ?? 0) > 0)
    return randomIn(schedule.cron, schedule, timed, 0, random) ?? timed
  if (timed) return timed
  const step = schedule.interval_minutes * 60_000
  const base =
    due && from.getTime() - due.getTime() < step
      ? Math.min(due.getTime(), from.getTime())
      : from.getTime()
  return new Date(base + step)
}

/** The expression's last time at or before `now` that is less than `minutes` old, if there is one. */
const openedWithin = (cron: string, zone: string | null, now: Date, minutes: number) => {
  let opened: Date | null = null
  let at = nextCron(cron, new Date(now.getTime() - (minutes + 1) * MINUTE), zone)
  while (at && at <= now) {
    opened = at
    at = nextCron(cron, at, zone)
  }
  return opened
}

/**
 * When a new or changed schedule with a cron expression runs first: its next time, as
 * `nextScheduleRun` has it. A random time added while its window is open (09:00 to 13:00, at
 * 10:30) still runs in what is left of it, unless the job already ran since the window opened.
 */
export const firstScheduleRun = (
  schedule: Timed & { cron: string; last_run_at?: Date | null },
  now: Date = new Date(),
  random: () => number = Math.random,
): Date | null => {
  const zone = schedule.timezone ?? null
  const minutes = schedule.random_minutes ?? 0
  if (minutes > 0) {
    const opened = openedWithin(schedule.cron, zone, now, minutes)
    const ran = schedule.last_run_at
    if (opened && !(ran && ran >= opened)) {
      const left = randomIn(schedule.cron, schedule, opened, now.getTime(), random)
      if (left) return left
    }
  }
  return nextCron(schedule.cron, now, zone) && nextScheduleRun(schedule, now, null, random)
}
