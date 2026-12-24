import { count, desc, eq, inArray } from 'drizzle-orm'
import { Effect } from 'effect'

import { firstRow, type Executor } from '../db'
import { alerts } from '../db/schema'
import { tryDb } from '../effect/run'

type Alert = typeof alerts.$inferSelect
export type NewAlert = {
  level: Alert['level']
  message: string
  project_id?: number | null | undefined
  card_id?: number | null | undefined
  run_id?: number | null | undefined
}

export const addAlert = Effect.fn('alerts.addAlert')(function* (db: Executor, alert: NewAlert) {
  return firstRow(
    yield* tryDb('alerts.insert', () =>
      db
        .insert(alerts)
        .values({
          level: alert.level,
          message: alert.message,
          project_id: alert.project_id ?? null,
          card_id: alert.card_id ?? null,
          run_id: alert.run_id ?? null,
        })
        .returning(),
    ),
  )
})

export const listAlerts = Effect.fn('alerts.listAlerts')(
  (db: Executor, { unread = false, limit = 50 }: { unread?: boolean; limit?: number } = {}) =>
    tryDb('alerts.list', () =>
      db
        .select()
        .from(alerts)
        .where(unread ? eq(alerts.read, false) : undefined)
        .orderBy(desc(alerts.id))
        .limit(limit),
    ),
)

/** How many the person has not read: all of them, not a page of them. */
export const countUnreadAlerts = Effect.fn('alerts.countUnreadAlerts')(function* (db: Executor) {
  const [row] = yield* tryDb('alerts.countUnread', () =>
    db.select({ n: count() }).from(alerts).where(eq(alerts.read, false)),
  )
  return row?.n ?? 0
})

export const markAlertsRead = Effect.fn('alerts.markAlertsRead')(function* (
  db: Executor,
  ids: readonly number[],
) {
  if (ids.length > 0)
    yield* tryDb('alerts.markRead', () =>
      db
        .update(alerts)
        .set({ read: true })
        .where(inArray(alerts.id, [...ids])),
    )
  return { ok: true as const }
})
