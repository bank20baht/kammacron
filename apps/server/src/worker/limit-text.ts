/**
 * What an agent says when it runs out of usage, read from the text of a failed run. Claude Code,
 * Codex and the APIs under them word it many ways ("You've hit your limit · resets 3am", "usage
 * limit reached", "429 Too Many Requests", "Try again in 2 hours"), and none of it is a documented
 * interface: these read the wordings seen so far, and what does not read stays unknown.
 */

const SAYS_LIMIT = [
  /\b(?:usage|spend(?:ing)?|weekly|daily|monthly|session|5-hour|five-hour)[ -]limits?\b/,
  /\brate.?limit/,
  /\bhit (?:your|the) (?:[\w-]+ ){0,3}limit\b/,
  /\blimits? (?:reached|exceeded)\b/,
  /\bquota\b/,
  /\bresource.?exhausted\b/,
  /\btoo many requests\b/,
  /\bout of (?:credits|usage|tokens)\b/,
  /\b429\b/,
]

/** Whether a failed run's text says the agent is out of usage. Read it only when the run failed. */
export const saysLimit = (text: string) => {
  const lower = text.toLowerCase()
  return SAYS_LIMIT.some((re) => re.test(lower))
}

const MINUTE = 60_000

/** A unit's length: d, day(s); h, hr(s), hour(s); m, min(s), minute(s) (not month); s, sec(s), second(s). */
const UNITS: [RegExp, number][] = [
  [/^(?:d|days?)$/, 24 * 60 * MINUTE],
  [/^(?:h|hrs?|hours?)$/, 60 * MINUTE],
  [/^(?:m|mins?|minutes?)$/, MINUTE],
  [/^(?:s|secs?|seconds?)$/, 1000],
]

const unitMs = (unit: string) => UNITS.find(([re]) => re.test(unit))?.[1] ?? 0

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** The last match of a global pattern. */
const lastMatch = (re: RegExp, text: string) => {
  let found: RegExpExecArray | null = null
  for (const m of text.matchAll(re)) found = m
  return found
}

/** "Claude AI usage limit reached|1796000000", `"resets_at": 1796000000`: Unix seconds. */
const epochReset = (text: string) => {
  const m = lastMatch(/(?:\||resets?_?at"?\s*[:=]\s*)(\d{10})\b/g, text)
  return m?.[1] ? Number(m[1]) * 1000 : null
}

/** "Try again in 2 hours 30 minutes", "retry in 45s", "resets in 3h": from now. */
const relativeReset = (text: string, now: number) => {
  const m = lastMatch(
    /(?:try again|retry|resets?|available|wait)\s+(?:in|after)\s+((?:\d+\s*[a-z]+[\s,]*(?:and\s+)?)+)/g,
    text,
  )
  if (!m?.[1]) return null
  let ms = 0
  for (const part of m[1].matchAll(/(\d+)\s*([a-z]+)/g))
    ms += Number(part[1]) * unitMs(part[2] ?? '')
  return ms > 0 ? now + ms : null
}

/** A time of day as written: 3am, 12:30am, 3:05 pm, 14:00. A bare hour needs am or pm. */
const clockTime = (hourText = '', minuteText?: string, half?: string) => {
  if (half === undefined && minuteText === undefined) return null
  const written = Number(hourText)
  const minute = minuteText === undefined ? 0 : Number(minuteText)
  if (minute > 59) return null
  if (half === undefined) return written > 23 ? null : { hour: written, minute }
  if (written < 1 || written > 12) return null
  return { hour: (written % 12) + (half === 'p' ? 12 : 0), minute }
}

/**
 * "resets 3am", "resets 12:30am", "try again at 3:05 PM", "resets Dec 11 at 9am": on this
 * machine's clock (a zone written after it, as Claude Code adds, is the person's own and so this
 * machine's too). A bare number is no time: it needs am/pm or minutes.
 */
const clockReset = (text: string, now: number) => {
  const m = lastMatch(
    /(?:resets?|try again|available)\s+(?:on\s+|at\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+\d{4})?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?m?\b/g,
    text,
  )
  if (!m) return null
  const [, month, day, hourText, minuteText, half] = m
  const time = clockTime(hourText, minuteText, half)
  if (!time) return null
  const { hour, minute } = time
  const at = new Date(now)
  at.setHours(hour, minute, 0, 0)
  const monthIndex = month === undefined ? -1 : MONTHS.indexOf(month)
  if (monthIndex >= 0 && day !== undefined) {
    at.setMonth(monthIndex, Number(day))
    // a date a while back is next year's ("resets Jan 2" read on Dec 30)
    if (at.getTime() < now - 24 * 60 * MINUTE) at.setFullYear(at.getFullYear() + 1)
    return at.getTime()
  }
  // a time of day already past today is tomorrow's
  if (at.getTime() <= now) at.setDate(at.getDate() + 1)
  return at.getTime()
}

/** When the agent says its usage comes back (ms), from a failed run's text; null when it does not say. */
export const resetFromText = (text: string, now = Date.now()) => {
  const lower = text.toLowerCase()
  const at = epochReset(lower) ?? relativeReset(lower, now) ?? clockReset(lower, now)
  return at !== null && at > now ? at : null
}
