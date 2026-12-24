import type { OAuthStorage } from '@20baht/elysia-oauth-provider'
import { and, eq, gt, isNull, like, lt, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import type { Db } from '../db'
import { oauthKv } from '../db/schema'
import { runService, tryCall, tryDb } from '../effect/run'

const live = () => or(isNull(oauthKv.expires_at), gt(oauthKv.expires_at, sql`now()`))
const expiry = (ttlSeconds?: number) =>
  ttlSeconds ? new Date(Date.now() + ttlSeconds * 1000) : null
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

const getValue = Effect.fn('oauth-storage.getValue')(function* (db: Db, key: string) {
  const [row] = yield* tryDb('oauth-storage.get', () =>
    db
      .select({ value: oauthKv.value })
      .from(oauthKv)
      .where(and(eq(oauthKv.key, key), live())),
  )
  return row?.value ?? null
})

const setValue = Effect.fn('oauth-storage.setValue')(function* (
  db: Db,
  key: string,
  value: unknown,
  opts?: { ttlSeconds?: number | undefined },
) {
  const expires_at = expiry(opts?.ttlSeconds)
  yield* tryDb('oauth-storage.set', () =>
    db
      .insert(oauthKv)
      .values({ key, value, expires_at })
      .onConflictDoUpdate({ target: oauthKv.key, set: { value, expires_at } }),
  )
})

const deleteKey = Effect.fn('oauth-storage.deleteKey')(function* (db: Db, key: string) {
  yield* tryDb('oauth-storage.delete', () => db.delete(oauthKv).where(eq(oauthKv.key, key)))
})

const listKeys = Effect.fn('oauth-storage.listKeys')(function* (db: Db, prefix: string) {
  const rows = yield* tryDb('oauth-storage.list', () =>
    db
      .select({ key: oauthKv.key })
      .from(oauthKv)
      .where(and(like(oauthKv.key, `${escapeLike(prefix)}%`), live())),
  )
  return rows.map((r) => r.key)
})

const consumeValue = Effect.fn('oauth-storage.consumeValue')(function* (db: Db, key: string) {
  const [row] = yield* tryDb('oauth-storage.consume', () =>
    db
      .delete(oauthKv)
      .where(and(eq(oauthKv.key, key), live()))
      .returning({ value: oauthKv.value }),
  )
  return row?.value ?? null
})

const compareAndSet = Effect.fn('oauth-storage.compareAndSet')(function* (
  db: Db,
  key: string,
  expectedVersion: number,
  value: { version: number },
  opts?: { ttlSeconds?: number | undefined },
) {
  const rows = yield* tryDb('oauth-storage.compareAndSet', () =>
    db
      .update(oauthKv)
      .set({ value, expires_at: expiry(opts?.ttlSeconds) })
      .where(
        and(
          eq(oauthKv.key, key),
          live(),
          sql`(${oauthKv.value}->>'version')::int = ${expectedVersion}`,
        ),
      )
      .returning({ key: oauthKv.key }),
  )
  return rows.length === 1
})

const compareAndDelete = Effect.fn('oauth-storage.compareAndDelete')(function* (
  db: Db,
  key: string,
  expectedVersion: number,
) {
  const rows = yield* tryDb('oauth-storage.compareAndDelete', () =>
    db
      .delete(oauthKv)
      .where(
        and(
          eq(oauthKv.key, key),
          live(),
          sql`(${oauthKv.value}->>'version')::int = ${expectedVersion}`,
        ),
      )
      .returning({ key: oauthKv.key }),
  )
  return rows.length === 1
})

/**
 * The OAuth provider's key-value store on this install's own database (PGlite or Postgres). Each
 * atomic primitive is one statement, so of two racing callers exactly one wins.
 */
export const dbOAuthStorage = (db: Db): OAuthStorage => ({
  get: <T>(key: string) => runService(getValue(db, key)) as Promise<T | null>,
  set: (key, value, opts) => runService(setValue(db, key, value, opts)),
  delete: (key) => runService(deleteKey(db, key)),
  list: (prefix) => runService(listKeys(db, prefix)),
  consume: <T>(key: string) => runService(consumeValue(db, key)) as Promise<T | null>,
  compareAndSet: (key, expectedVersion, value, opts) =>
    runService(compareAndSet(db, key, expectedVersion, value, opts)),
  compareAndDelete: (key, expectedVersion) =>
    runService(compareAndDelete(db, key, expectedVersion)),
})

/** Expired keys go (housekeeping). */
export const purgeOAuth = Effect.fn('oauth-storage.purgeOAuth')((db: Db) =>
  tryDb('oauth-storage.purge', () => db.delete(oauthKv).where(lt(oauthKv.expires_at, sql`now()`))),
)

type Grants = {
  provider: {
    listGrants: () => Promise<{ id: string; userId: string }[]>
    revokeGrant: (grantId: string, userId: string) => Promise<void>
  }
}

/**
 * Ends every OAuth connection. With OAuth on, grant by grant (clients stay registered); with it
 * off there is no provider to ask, and old grants must not come back when it is turned on again.
 */
export const disconnectOAuth = Effect.fn('oauth-storage.disconnectOAuth')(function* (
  db: Db,
  oauth: Grants | null,
) {
  if (!oauth) {
    yield* tryDb('oauth-storage.deleteAll', () => db.delete(oauthKv))
    return
  }
  const grants = yield* tryCall('listing the OAuth grants', () => oauth.provider.listGrants())
  for (const grant of grants)
    yield* tryCall('revoking an OAuth grant', () =>
      oauth.provider.revokeGrant(grant.id, grant.userId),
    )
})
