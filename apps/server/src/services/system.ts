import { Effect } from 'effect'

import type { AppContext } from '../context'
import type { QuotaSettings } from '../db/schema'
import { disconnectOAuth } from './oauth-storage'
import { RETENTION_KEYS } from './retention'
import { getSettings, rotateToken, updateSettings } from './settings'
import { dual } from '../effect/bridge'

/**
 * The settings as the API gives them: what a person sets, never the row itself (it also holds the
 * hash of the API token, which is nobody's to read).
 */
const shown = (row: Awaited<ReturnType<typeof getSettings>>, oauth: boolean) => {
  const quota: QuotaSettings = row.quota ?? {}
  return {
    paused: row.paused,
    stale_minutes: row.stale_minutes,
    ...Object.fromEntries(RETENTION_KEYS.map((k) => [k, row[k]])),
    allowed_hosts: row.allowed_hosts,
    worker_path: row.worker_path,
    concurrency: row.concurrency,
    webhook_url: row.webhook_url,
    desktop_notifications: row.desktop_notifications,
    public_url: row.public_url,
    quota,
    oauth,
  }
}

export const systemService = {
  settings: (ctx: Pick<AppContext, 'db' | 'oauth'>) =>
    Effect.gen(function* () {
      return shown(yield* Effect.promise(() => dual(getSettings(ctx.db))), ctx.oauth !== null)
    }),

  updateSettings: (
    ctx: Pick<AppContext, 'db' | 'auth' | 'oauth'>,
    body: Parameters<typeof updateSettings>[1],
  ) =>
    Effect.gen(function* () {
      const row = yield* Effect.promise(() => dual(updateSettings(ctx.db, body)))
      if (body.allowed_hosts) ctx.auth.allowedHosts = row.allowed_hosts
      return shown(row, ctx.oauth !== null)
    }),

  rotateToken: (ctx: Pick<AppContext, 'db' | 'auth' | 'oauth' | 'secretsPath' | 'secrets'>) =>
    Effect.gen(function* () {
      const next = yield* Effect.promise(() =>
        dual(rotateToken(ctx.db, ctx.secretsPath, ctx.secrets)),
      )
      Object.assign(ctx.secrets, next)
      ctx.auth.apiToken = next.api_token
      ctx.auth.sessionSecret = next.session_secret
      // a new token means "cut everyone off": connected OAuth clients too
      yield* Effect.promise(() => dual(disconnectOAuth(ctx.db, ctx.oauth)))
    }),
}
