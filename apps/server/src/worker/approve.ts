import { tryDb } from '../effect/run'
import { Effect } from 'effect'
import { eq } from 'drizzle-orm'

import type { Db } from '../db'
import { cards } from '../db/schema'
import { addComment, moveCard } from '../services/cards'
import { invalid } from '../services/errors'

/**
 * Approve: the person read what the run left and agrees; the card is done. kammacron merges and
 * pushes nothing itself: where the work went is the playbook's business.
 */
export const approveCard = Effect.fn('approve.approveCard')(function* (db: Db, cardId: number) {
  const [card] = yield* tryDb('approve.approveCard', () =>
    db.select().from(cards).where(eq(cards.id, cardId)),
  )
  if (!card) return yield* invalid('NOT_FOUND', `card #${String(cardId)} not found`)
  if (card.status !== 'review')
    return yield* invalid('NOT_IN_REVIEW', `card #${String(cardId)} is ${card.status}, not review`)
  yield* addComment(db, cardId, { author: 'user', body: 'Approved.' })
  return yield* moveCard(db, cardId, { status: 'done' })
})
