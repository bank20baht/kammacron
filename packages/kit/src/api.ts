import { Injectable } from '@angular/core'
import { createEden } from '@20baht/angular/eden'
import type { App } from 'server'

/**
 * The typed client of the Elysia server: `inject(Api).client.api.status.get()`.
 * Types come from `apps/server/dist/types` (`bun run --filter server build:types`).
 */
@Injectable({ providedIn: 'root' })
export class Api {
  /**
   * Always the page's own origin. kammacron serves the web app itself, and in dev `ng serve`
   * proxies `/api`, `/live`, `/files` and `/mcp` to it (`apps/web/proxy.conf.json`), so the
   * session cookie (SameSite=Strict) and the Host/Origin checks see one origin.
   */
  readonly client = createEden<App>({ baseUrl: globalThis.location.origin })
}
