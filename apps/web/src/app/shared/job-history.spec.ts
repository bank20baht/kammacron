import { durationText, historyStats, sparkline, type JobRun } from './job-history'

const run = (id: number, status: JobRun['status'], ms: number | null): JobRun => ({
  id,
  status,
  started_at: '2026-12-05T10:00:00Z',
  ended_at: null,
  exit_code: null,
  output: null,
  attempts: 1,
  http_status: null,
  duration_ms: ms,
})

describe('a job’s history', () => {
  // newest first, as the server lists them
  const runs = [
    run(5, 'running', null),
    run(4, 'succeeded', 300),
    run(3, 'failed', 900),
    run(2, 'skipped', null),
    run(1, 'succeeded', 100),
  ]

  it('counts the times that ran to an end, and takes the middle one as typical', () => {
    expect(historyStats(runs)).toEqual({
      total: 3,
      passed: 2,
      rate: 67,
      min: 100,
      median: 300,
      max: 900,
    })
    expect(historyStats([run(1, 'running', null)])).toBeNull()
  })

  it('draws how long each took, oldest on the left, with a dot where one failed', () => {
    expect(sparkline(runs)).toEqual({
      count: 3,
      points: '0,25.11 50,2 100,19.33',
      failed: [{ x: 50, y: 2 }],
    })
    expect(sparkline([run(1, 'succeeded', 100)])).toBeNull()
  })

  it('says a duration in the unit it reads best in', () => {
    expect([840, 3200, 245_000].map(durationText)).toEqual(['840 ms', '3.2 s', '4 min 5 s'])
  })
})
