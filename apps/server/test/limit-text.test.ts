import { describe, expect, test } from 'bun:test'

import { resetFromText, saysLimit } from '../src/worker/limit-text'

/** A time today on this machine's clock, as ms. */
const today = (hour: number, minute = 0) => {
  const d = new Date(2026, 11, 10, hour, minute, 0, 0)
  return d.getTime()
}

describe('what an agent says at its usage limit', () => {
  test('the wordings of Claude Code, Codex and the APIs under them', () => {
    for (const text of [
      "You've hit your limit · resets 3am (Asia/Bangkok)",
      "You've hit your weekly limit",
      'Claude AI usage limit reached|1796000000',
      'API Error: 429 {"type":"rate_limit_error"}',
      "You've hit your usage limit. Upgrade to Pro or try again in 2 hours.",
      'Quota exceeded for this project',
      'RESOURCE_EXHAUSTED',
      'Too Many Requests',
      'You are out of credits',
      '5-hour limit reached',
    ])
      expect(saysLimit(text)).toBe(true)
  })

  test('other failures are not a limit', () => {
    for (const text of [
      'stream disconnected',
      'Failed to authenticate. API Error: 401',
      'the build failed in 3 files',
      'max turns reached',
    ])
      expect(saysLimit(text)).toBe(false)
  })
})

describe('when it says usage comes back', () => {
  const now = today(1)

  test('Unix seconds', () => {
    expect(resetFromText('Claude AI usage limit reached|1800000000', now)).toBe(1_800_000_000_000)
    expect(resetFromText('{"resets_at": 1800000000}', now)).toBe(1_800_000_000_000)
  })

  test('a while from now', () => {
    expect(resetFromText('Try again in 2 hours 30 minutes.', now)).toBe(now + 150 * 60_000)
    expect(resetFromText('quota exceeded, retry in 45s', now)).toBe(now + 45_000)
    expect(resetFromText('resets in 1d 2h', now)).toBe(now + 26 * 60 * 60_000)
  })

  test('a time of day: later today, or tomorrow once it is past', () => {
    expect(resetFromText("You've hit your limit · resets 3am (Asia/Bangkok)", now)).toBe(today(3))
    expect(resetFromText('try again at 3:05 PM', now)).toBe(today(15, 5))
    expect(resetFromText('limit reached ∙ resets 12:30am', today(23))).toBe(
      today(0, 30) + 24 * 60 * 60_000,
    )
    expect(resetFromText('resets at 14:00', now)).toBe(today(14))
  })

  test('a date and a time', () => {
    expect(resetFromText('weekly limit reached, resets Dec 12 at 9am', now)).toBe(
      new Date(2026, 11, 12, 9).getTime(),
    )
    // early January read in late December is next year's
    expect(resetFromText('resets Jan 2 at 9am', now)).toBe(new Date(2027, 0, 2, 9).getTime())
  })

  test('nothing it can read as a time', () => {
    expect(resetFromText('usage limit reached', now)).toBeNull()
    expect(resetFromText('limit reached, resets when 3 files are done', now)).toBeNull()
    expect(resetFromText('resets 13pm', now)).toBeNull()
  })
})
