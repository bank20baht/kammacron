import { t } from '../core/i18n/i18n.service'
import { daysWith, describeCron, every, foldCommandRuns, gapMinutes, occurrences } from './cron'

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

  it('folds a busy day of a command into one line and keeps a quiet day as it is', () => {
    const run = (
      id: number,
      schedule: number,
      iso: string,
      status: 'succeeded' | 'failed' = 'succeeded',
    ) => ({
      id,
      schedule_id: schedule,
      project_id: 1,
      status,
      started_at: iso,
      ended_at: iso,
      exit_code: status === 'failed' ? 1 : 0,
    })
    const busy = Array.from({ length: 10 }, (_, i) =>
      run(i + 1, 1, `2026-11-25T0${String(i % 10)}:00:00`, i < 3 ? 'failed' : 'succeeded'),
    )
    const quiet = [run(50, 2, '2026-11-25T09:00:00'), run(51, 2, '2026-11-26T09:00:00')]
    const { days, each } = foldCommandRuns([...busy, ...quiet])
    expect(days).toEqual([
      { schedule_id: 1, project_id: 1, day: '2026-11-25', count: 10, failed: 3 },
    ])
    expect(each.map((r) => r.id)).toEqual([50, 51])
  })
})
