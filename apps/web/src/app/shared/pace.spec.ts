import { paceAllowance } from './pace'

/** The cases of the server's `weekly pace` (apps/server/test/units.test.ts), the same numbers. */
describe('weekly pace, as the server sums it', () => {
  const DAY = 24 * 60 * 60_000
  const start = Date.parse('2026-11-22T00:00:00Z')
  const resets = new Date(start + 7 * DAY).toISOString()

  it('a seventh of the target for each day begun: the first at once, the last whole', () => {
    expect(paceAllowance(resets, 0.7, start)).toBeCloseTo(0.1)
    expect(paceAllowance(resets, 0.7, start + 2.5 * DAY)).toBeCloseTo(0.3)
    expect(paceAllowance(resets, 0.7, start + 6.9 * DAY)).toBeCloseTo(0.7)
  })

  it('days left unspent carry over: 30% by Tuesday of a week begun on Sunday', () => {
    expect(paceAllowance(resets, 0.7, start + 2 * DAY + 60_000)).toBeCloseTo(0.3)
  })

  it('without a reset time that reads, none', () => {
    expect(paceAllowance(null, 0.7, start)).toBeNull()
    expect(paceAllowance('soon', 0.7, start)).toBeNull()
  })
})
