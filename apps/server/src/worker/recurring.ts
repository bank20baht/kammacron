import { tryDb, transaction } from '../effect/run'
import { Effect } from 'effect'
import { and, eq, isNull, or, lte } from 'drizzle-orm'
import type { Executor } from '../db'
import { AUTOPILOT_TAG, cards, scheduleRuns, schedules, type RecurringCard } from '../db/schema'
import { createCards, moveCard } from '../services/cards'
import { nextScheduleRun } from '../services/cron'

type Schedule = typeof schedules.$inferSelect

const materialize = Effect.fn('recurring.materialize')(function* (
  db: Executor,
  s: Schedule,
  template: RecurringCard,
) {
  const lastId = s.last_card_id
  const [previous] =
    lastId === null
      ? []
      : yield* tryDb('recurring.materialize', () =>
          db
            .select()
            .from(cards)
            .where(and(eq(cards.id, lastId), eq(cards.project_id, s.project_id)))
            .for('update'),
        )
  if (previous && !previous.archived && template.duplicate !== 'always-create') {
    if (previous.status !== 'done')
      return { id: previous.id, action: 'already open', status: 'skipped' as const }
    if (template.duplicate === 'reopen') {
      yield* moveCard(db, previous.id, { status: 'todo' })
      return { id: previous.id, action: 'reopened', status: 'succeeded' as const }
    }
  }
  const human = template.owner !== 'auto-pilot'
  const tags = (template.tags ?? []).filter((t) => t !== AUTOPILOT_TAG)
  if (!human) tags.push(AUTOPILOT_TAG)
  const [row] = yield* createCards(db, [
    { project_id: s.project_id, title: template.title, body: template.body, human, tags },
  ])
  if (!row) throw new Error('Could not create scheduled card')
  return { id: row.id, action: 'created', status: 'succeeded' as const }
})

/** Card, history and the next due time commit together, including after restarts. */
export const recurringCard = Effect.fn('recurring.recurringCard')(function* (
  db: Executor,
  scheduleId: number,
  now: Date,
) {
  return yield* transaction(db, 'recurring.recurringCard', (tx) =>
    Effect.gen(function* () {
      const [s] = yield* tryDb('recurring.lockSchedule', () =>
        tx
          .select()
          .from(schedules)
          .where(
            and(
              eq(schedules.id, scheduleId),
              eq(schedules.enabled, true),
              or(isNull(schedules.next_run_at), lte(schedules.next_run_at, now)),
            ),
          )
          .for('update'),
      )
      if (!s?.create_card) return
      const result = yield* materialize(tx, s, s.create_card)
      const output = result.action + ' #' + String(result.id)
      yield* tryDb('recurring.advanceSchedule', () =>
        tx
          .update(schedules)
          .set({
            last_card_id: result.id,
            last_run_at: now,
            last_result: output,
            next_run_at: nextScheduleRun(s, now, s.next_run_at),
          })
          .where(eq(schedules.id, s.id)),
      )
      yield* tryDb('recurring.recordResult', () =>
        tx.insert(scheduleRuns).values({
          schedule_id: s.id,
          project_id: s.project_id,
          schedule_name: s.name,
          kind: 'card',
          started_at: now,
          ended_at: new Date(),
          status: result.status,
          output,
        }),
      )
    }),
  )
})

export const skipMissed = Effect.fn('recurring.skipMissed')(function* (
  db: Executor,
  s: Schedule,
  now: Date,
) {
  const due = s.next_run_at
  if (!due || s.missed !== 'skip' || nextScheduleRun(s, due, due, () => 0) > now) return false
  yield* tryDb('recurring.skipMissed', () =>
    db
      .update(schedules)
      .set({ next_run_at: nextScheduleRun(s, now), last_result: 'skipped missed time' })
      .where(and(eq(schedules.id, s.id), eq(schedules.next_run_at, due))),
  )
  return true
})
