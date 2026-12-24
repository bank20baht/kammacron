/**
 * Where a card dropped into a column sits: `column` is the column as it is drawn without the card
 * itself, `before` the card it was dropped in front of (null: at the end). Between two cards it
 * takes the middle; the server spreads a column out again when its cards get too close.
 * `newestFirst`: the column is drawn from its highest position down, so a place further up is a
 * higher position.
 */
export const positionAt = (
  column: readonly { id: number; position: number }[],
  before: number | null,
  newestFirst = false,
): number => {
  const found = before === null ? -1 : column.findIndex((c) => c.id === before)
  const at = found < 0 ? column.length : found
  const prev = column[at - 1]?.position
  const next = column[at]?.position
  const step = newestFirst ? -1 : 1
  if (prev === undefined) return next === undefined ? 1 : next - step
  return next === undefined ? prev + step : (prev + next) / 2
}
