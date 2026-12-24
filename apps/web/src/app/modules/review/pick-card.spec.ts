import { pickCard, showCard, type Shown } from './pick-card'

describe('the review card shown', () => {
  it('is the one asked for, else the first', () => {
    expect(pickCard([3, 5, 8], 5)).toBe(5)
    expect(pickCard([3, 5, 8], null)).toBe(3)
    expect(pickCard([3, 5, 8], 99)).toBe(3)
    expect(pickCard([], null)).toBeNull()
  })

  it('moves on to the card after one that was decided', () => {
    const before = { ids: [3, 5, 8], shown: 5 }
    expect(pickCard([3, 8], 5, before)).toBe(8)
    // the last one decided: the one before it
    expect(pickCard([3, 5], 8, { ids: [3, 5, 8], shown: 8 })).toBe(5)
    // the queue emptied
    expect(pickCard([], 5, before)).toBeNull()
    // the live list answers again with the same cards: the card moved on to stays
    expect(pickCard([3, 8], 5, { ids: [3, 8], shown: 8 })).toBe(8)
  })

  it('keeps the card shown when none is asked for', () => {
    expect(pickCard([3, 5, 8], null, { ids: [3, 5, 8], shown: 8 })).toBe(8)
  })
})

describe('the review card shown, with a draft in it', () => {
  /** The page's answers one after another, as the queue and the draft change. */
  const page = () => {
    let last: Shown | undefined
    return (ids: number[], wanted: number | null, holding = false) => {
      last = showCard(ids, wanted, holding, last)
      return last.shown
    }
  }

  it('moves on as before while nothing is typed', () => {
    const show = page()
    expect(show([3, 5, 8], null)).toBe(3)
    expect(show([3, 5, 8], 5)).toBe(5)
    // decided: the one after it, and it stays through the list's next answers
    expect(show([3, 8], 5)).toBe(8)
    expect(show([3, 8], 5)).toBe(8)
    expect(show([3], 5)).toBe(3)
    expect(show([], 5)).toBeNull()
  })

  it('keeps a card that left the queue for as long as it holds a draft', () => {
    const show = page()
    expect(show([3, 5, 8], 5)).toBe(5)
    // someone else approved it while a comment was being written
    expect(show([3, 8], 5, true)).toBe(5)
    // the queue goes on changing under it, down to nothing
    expect(show([8], 5, true)).toBe(5)
    expect(show([], 5, true)).toBe(5)
    expect(show([8, 9], 5, true)).toBe(5)
    // the draft saved or dropped: on to the card that came after it in the queue as it was
    expect(show([8, 9], 5, false)).toBe(8)
  })

  it('lets another card be asked for: the route has asked about the draft by then', () => {
    const show = page()
    expect(show([3, 5, 8], 5)).toBe(5)
    expect(show([3, 8], 5, true)).toBe(5)
    expect(show([3, 8], 3, true)).toBe(3)
  })

  it('holds nothing back for a card still in the queue', () => {
    const show = page()
    expect(show([3, 5, 8], 5, true)).toBe(5)
    expect(show([3, 5, 8], 8, true)).toBe(8)
  })
})
