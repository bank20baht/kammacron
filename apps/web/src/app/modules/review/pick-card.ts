/**
 * The card the review page shows: `wanted` (from `?card=`), else the one shown before. One that
 * left the queue (approved, sent back) gives way to the card that came after it in the queue as
 * it was, else the one before it, so a decision moves on down the queue. A later answer (the
 * live list sends more than one) keeps that card; with nothing to go by, the first.
 */
export const pickCard = (
  ids: readonly number[],
  wanted: number | null,
  previous?: { ids: readonly number[]; shown: number | null },
): number | null => {
  const shown = previous?.shown ?? null
  const target = wanted ?? shown
  if (target !== null && ids.includes(target)) return target
  const before = previous?.ids ?? []
  const at = target === null ? -1 : before.indexOf(target)
  const stays = (id: number) => ids.includes(id)
  if (at >= 0) {
    const after = before.slice(at + 1).find(stays)
    const earlier = before.slice(0, at).reverse().find(stays)
    return after ?? earlier ?? ids[0] ?? null
  }
  return shown !== null && stays(shown) ? shown : (ids[0] ?? null)
}

/** The card shown, and the queue as it was when that card was last in it. */
export type Shown = { shown: number | null; queue: readonly number[] }

/**
 * `pickCard` for a card that may hold a draft. While it does (`holding`) and no other card is
 * asked for, it stays shown though it has left the queue (someone else decided it, or the person
 * approved it with a comment half written): the card that takes its place would wipe what was
 * typed. Once the draft is saved or dropped the page moves on, from the queue as it was.
 */
export const showCard = (
  ids: readonly number[],
  wanted: number | null,
  holding: boolean,
  previous?: Shown,
): Shown => {
  const shown = previous?.shown ?? null
  const left = shown !== null && !ids.includes(shown)
  if (previous && left && holding && (wanted === null || wanted === shown)) return previous
  return { shown: pickCard(ids, wanted, previous && { ids: previous.queue, shown }), queue: ids }
}
