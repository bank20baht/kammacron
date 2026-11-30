import { Effect } from 'effect'

import type { AppContext } from '../context'
import type { QuotaSettings } from '../db/schema'
import { disconnectOAuth } from './oauth-storage'
import { RETENTION_KEYS } from './retention'
import { getSettings, rotateToken, updateSettings } from './settings'

export const systemService = {
  settings: (ctx: Pick<AppContext, 'db' | 'oauth'>) =>
    Effect.gen(function* () {
      const row = yield* Effect.promise(() => getSettings(ctx.db))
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
        oauth: ctx.oauth !== null,
      }
    }),

  updateSettings: (
    ctx: Pick<AppContext, 'db' | 'auth'>,
    body: Parameters<typeof updateSettings>[1],
  ) =>
    Effect.gen(function* () {
      const row = yield* Effect.promise(() => updateSettings(ctx.db, body))
      if (body.allowed_hosts) ctx.auth.allowedHosts = row.allowed_hosts
      return row
    }),

  rotateToken: (ctx: Pick<AppContext, 'db' | 'auth' | 'oauth' | 'secretsPath' | 'secrets'>) =>
    Effect.gen(function* () {
      const next = yield* Effect.promise(() => rotateToken(ctx.db, ctx.secretsPath, ctx.secrets))
      Object.assign(ctx.secrets, next)
      ctx.auth.apiToken = next.api_token
      ctx.auth.sessionSecret = next.session_secret
      // a new token means "cut everyone off": connected OAuth clients too
      yield* Effect.promise(() => disconnectOAuth(ctx.db, ctx.oauth))
    }),
}
