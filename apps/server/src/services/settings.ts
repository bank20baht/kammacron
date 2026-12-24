import { tryDb } from '../effect/run'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'

import { firstRow, type Executor } from '../db'
import { settings } from '../db/schema'
import { hashToken, newToken, readSecrets, writeSecrets, type Secrets } from '../secrets'
import type { RetentionKey } from './retention'

export type Settings = typeof settings.$inferSelect

export const getSettings = Effect.fn('settings.getSettings')(function* (db: Executor) {
  const [row] = yield* tryDb('settings.row', () =>
    db.select().from(settings).where(eq(settings.id, 1)),
  )
  if (!row) throw new Error('settings row missing: call ensureSecrets on boot')
  return row
})

/**
 * On boot: makes `secrets.json` and the settings row on first start, and on later starts
 * checks they still agree (a restored DB with another install's secrets would lock the user out).
 */
export const ensureSecrets = Effect.fn('settings.ensureSecrets')(function* (
  db: Executor,
  path: string,
) {
  const stored = yield* readSecrets(path)
  const secrets: Secrets = {
    api_token: stored?.api_token ?? newToken(),
    session_secret: stored?.session_secret ?? newToken(),
    // webhook secrets were made from the API token: kept, those already given out still work
    hook_key: stored?.hook_key ?? stored?.api_token ?? newToken(),
  }
  if (!stored?.hook_key) yield* writeSecrets(path, secrets)
  const hash = hashToken(secrets.api_token)
  const [row] = yield* tryDb('settings.rowOnBoot', () =>
    db.select().from(settings).where(eq(settings.id, 1)),
  )
  if (!row)
    yield* tryDb('settings.insert', () =>
      db.insert(settings).values({ id: 1, api_token_hash: hash }),
    )
  else if (row.api_token_hash !== hash)
    yield* tryDb('settings.matchTokenHash', () =>
      db.update(settings).set({ api_token_hash: hash }).where(eq(settings.id, 1)),
    )
  return secrets
})

/** A new API token; the old one stops working at once. Also renews the session cookie. Webhook secrets stay. */
export const rotateToken = Effect.fn('settings.rotateToken')(function* (
  db: Executor,
  path: string,
  current: Secrets,
) {
  const next: Secrets = { ...current, api_token: newToken(), session_secret: newToken() }
  yield* writeSecrets(path, next)
  yield* tryDb('settings.rotateTokenHash', () =>
    db
      .update(settings)
      .set({ api_token_hash: hashToken(next.api_token) })
      .where(eq(settings.id, 1)),
  )
  return next
})

export const updateSettings = Effect.fn('settings.updateSettings')(function* (
  db: Executor,
  patch: Partial<
    Pick<
      Settings,
      | 'paused'
      | 'stale_minutes'
      | RetentionKey
      | 'allowed_hosts'
      | 'worker_path'
      | 'concurrency'
      | 'webhook_url'
      | 'desktop_notifications'
      | 'public_url'
      | 'quota'
    >
  >,
) {
  // a quota names the agents it changes: the other's stays as it was
  const quota = patch.quota && { ...(yield* getSettings(db)).quota, ...patch.quota }
  return firstRow(
    yield* tryDb('settings.update', () =>
      db
        .update(settings)
        .set({ ...patch, ...(quota ? { quota } : {}) })
        .where(eq(settings.id, 1))
        .returning(),
    ),
  )
})
