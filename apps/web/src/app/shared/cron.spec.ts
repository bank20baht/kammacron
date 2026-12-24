import { t } from '../core/i18n/i18n.service'
import {
  busyDays,
  cronWords,
  daysWith,
  describeCron,
  describeRandom,
  every,
  gapMinutes,
  occurrences,
  randomMinutesUntil,
  randomUntil,
} from './cron'

const at = (s: string) => new Date(s)

describe('cron', () => {
  const now = at('2026-11-25T10:00:00Z')

  it('steps from the next time, inside the range only', () => {
    const job = { every_minutes: 60, next_at: '2026-11-25T10:30:00Z', off: null }
    const times = occurrences(job, at('2026-11-25T00:00:00Z'), at('2026-11-25T13:00:00Z'), now)
    expect(times.map((d) => d.toISOString().slice(11, 16))).toEqual(['10:30', '11:30', '12:30'])
  })

  it('a range further ahead starts on the job’s own beat', () => {
    const job = { every_minutes: 60, next_at: '2026-11-25T10:30:00Z', off: null }
    const times = occurrences(job, at('2026-11-26T00:00:00Z'), at('2026-11-26T02:00:00Z'), now)
    expect(times.map((d) => d.toISOString().slice(11, 16))).toEqual(['00:30', '01:30'])
  })

  it('a past next time counts from now; an off job never runs; the cap holds', () => {
    const late = { every_minutes: 30, next_at: '2026-11-24T00:00:00Z', off: null }
    expect(occurrences(late, at('2026-11-20T00:00:00Z'), at('2026-11-25T11:00:00Z'), now)).toEqual([
      at('2026-11-25T10:00:00Z'),
      at('2026-11-25T10:30:00Z'),
    ])
    expect(
      occurrences({ ...late, off: 'worker off' }, now, at('2026-12-01T00:00:00Z'), now),
    ).toEqual([])
    expect(occurrences(late, now, at('2027-01-01T00:00:00Z'), now, 5)).toHaveLength(5)
  })

  it('a job every 5 minutes over a month marks every day, a day at a time', () => {
    const often = { every_minutes: 5, next_at: '2026-11-25T10:00:00Z', off: null }
    const times = occurrences(often, now, at('2026-12-25T10:00:00Z'), now)
    // a cap over the whole range stopped after 400 times, about a day and a half
    expect(daysWith(times).length).toBeGreaterThanOrEqual(30)
    expect(
      times.filter((d) => d.toDateString() === at('2026-12-10T12:00:00Z').toDateString()),
    ).toHaveLength(48)
    expect(gapMinutes(often, times)).toBe(5)
  })

  it('days and intervals in words', () => {
    expect(
      daysWith([at('2026-11-25T10:00:00'), at('2026-11-25T11:00:00'), at('2026-11-26T01:00:00')]),
    ).toEqual(['2026-11-25', '2026-11-26'])
    expect([30, 60, 360, 1440, 4320].map((m) => every(t, m))).toEqual([
      'every 30 min',
      'hourly',
      'every 6 h',
      'daily',
      'every 3 days',
    ])
  })

  it('a cron job goes by the times the server listed, not its interval', () => {
    const job = {
      every_minutes: 1440,
      next_at: '2026-11-25T12:00:00Z',
      off: null,
      times: ['2026-11-25T09:00:00Z', '2026-11-25T12:00:00Z', '2026-11-25T13:00:00Z'],
    }
    const times = occurrences(job, at('2026-11-25T00:00:00Z'), at('2026-11-25T13:00:00Z'), now)
    expect(times.map((d) => d.toISOString().slice(11, 16))).toEqual(['12:00'])
    expect(
      gapMinutes(
        job,
        job.times.map((s) => new Date(s)),
      ),
    ).toBe(60)
    expect(gapMinutes({ ...job, times: null }, [])).toBe(1440)
  })

  it('says a cron expression in words, and leaves an unusual one as it is', () => {
    expect(describeCron(t, '*/30 * * * *')).toBe('every 30 min')
    expect(describeCron(t, '* * * * *')).toBe('every minute')
    expect(describeCron(t, '0 * * * *')).toBe('hourly')
    expect(describeCron(t, '0 */6 * * *')).toBe('every 6 h')
    expect(describeCron(t, '0 9 * * *')).toBe('daily at 09:00')
    expect(describeCron(t, '5 4 * * *')).toBe('daily at 04:05')
    expect(describeCron(t, '0 9 * * 1-5')).toBe('0 9 * * 1-5')
    expect(describeCron(t, '10 * * * *')).toBe('10 * * * *')
    expect(describeCron(t, 'nonsense')).toBe('nonsense')
  })

  it('a random time is a window from the time of day to "until"', () => {
    expect(randomMinutesUntil('0 9 * * 1-5', '13:00')).toBe(240)
    expect(randomMinutesUntil('30 7 * * 2,4', '07:45:00')).toBe(15)
    // over midnight
    expect(randomMinutesUntil('0 22 * * *', '02:00')).toBe(240)
    expect(randomMinutesUntil('0 9 * * *', '09:00')).toBe(0)
    // no one time of day to start from, or no time
    expect(randomMinutesUntil('*/15 * * * *', '13:00')).toBeNull()
    expect(randomMinutesUntil('0 9,17 * * *', '13:00')).toBeNull()
    expect(randomMinutesUntil('0 9 * * *', 'soon')).toBeNull()

    expect(randomUntil('0 9 * * 1-5', 240)).toBe('13:00')
    expect(randomUntil('0 22 * * *', 240)).toBe('02:00')
    expect(randomUntil('0 9 * * *', 0)).toBeNull()
    expect(randomUntil('15 * * * *', 30)).toBeNull()
    expect(randomUntil(null, 30)).toBeNull()

    expect(describeRandom(t, '0 9 * * *', 240)).toBe('random, until 13:00')
    expect(describeRandom(t, '15 * * * *', 30)).toBe('random, within 30 min')
    expect(describeRandom(t, '0 9 * * *', 0)).toBeNull()
  })

  it('a busy day of a job is one line; a quiet day is left to its own marks', () => {
    const day = (schedule: number, start: string, count: number, failed = 0) => ({
      schedule_id: schedule,
      project_id: 1,
      day_start: new Date(start).toISOString(),
      count,
      failed,
    })
    expect(
      busyDays([day(1, '2026-11-25T00:00:00', 10, 3), day(2, '2026-11-25T00:00:00', 2)]),
    ).toEqual([{ schedule_id: 1, project_id: 1, day: '2026-11-25', count: 10, failed: 3 }])
  })
})

describe('a job’s times in words', () => {
  it('says the plain shapes as a sentence', () => {
    expect(cronWords('0 9 * * 1-5')).toBe('Runs on weekdays at 09:00')
    expect(cronWords('*/15 * * * *')).toBe('Runs every 15 minutes')
    expect(cronWords('30 7 * * 2,4')).toBe('Runs on Tue and Thu at 07:30')
  })

  it('keeps the expression when no sentence says it', () => {
    // "a custom schedule" would say less than the five fields do
    expect(cronWords('0 9,17 * * *')).toBe('0 9,17 * * *')
    expect(cronWords('0 0 1 * *')).toBe('0 0 1 * *')
    expect(cronWords('not cron')).toBe('not cron')
  })
})
