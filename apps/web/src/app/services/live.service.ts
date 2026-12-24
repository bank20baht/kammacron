import { inject, Injectable } from '@angular/core'
import { liveClient, typedLive, type LiveClient } from '@20baht/live/browser'
import type { App } from '@kammacron/kit'

import { SessionService } from './session.service'

/**
 * The page's one live stream (`POST /live`), typed by the server's routes. The client closes it
 * when the page is put away and opens it again when the page comes back from the bfcache. When
 * the server refuses the stream's cookie, the session is over: the token page, not a silent retry.
 */
@Injectable({ providedIn: 'root' })
export class LiveService {
  private readonly session = inject(SessionService)
  readonly live = typedLive<App>(this.client())

  /**
   * The client, with its writes watched: `mutate` sends its own `fetch`, past the HTTP
   * interceptor that ends the session on a 401, so a write refused for the cookie says so here.
   */
  private client(): LiveClient {
    const client = liveClient({
      url: '/live',
      onUnauthorized: () => {
        this.session.expired()
      },
    })
    return {
      subscribe: (request, listener) => client.subscribe(request, listener),
      close: () => {
        client.close()
      },
      mutate: async (request, options) => {
        try {
          return await client.mutate(request, options)
        } catch (error) {
          // by its status, not its class: a federated remote may bring its own copy of the client
          if ((error as { status?: unknown } | null)?.status === 401) this.session.expired()
          throw error
        }
      },
    }
  }
}
