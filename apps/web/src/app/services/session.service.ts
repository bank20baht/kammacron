import { inject, Injectable, signal } from '@angular/core'
import { Router } from '@angular/router'
import { describeError } from '@kammacron/kit'

const NEEDS_TOKEN = 'needs-token'
/** The one answer that means "no session": the cookie is missing, or the credential was refused. */
const UNAUTHORIZED = 401

export type SessionState = 'unknown' | 'open' | typeof NEEDS_TOKEN

/**
 * An answer to a session request that is not about the credential (a host or origin the server
 * does not allow, a server in trouble): its status and body, as `describeError` reads them.
 */
class SessionAnswerError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`the session answered ${String(status)}`)
    this.name = 'SessionAnswerError'
  }
}

const refused = async (response: Response): Promise<SessionAnswerError> =>
  new SessionAnswerError(response.status, await response.json().catch(() => null))

/**
 * The web session: `GET /api/session` says whether the cookie is there; one is opened with the API
 * token, or with the one-time code of `kammacron open` (`POST /api/session`).
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  readonly state = signal<SessionState>('unknown')
  /**
   * Why the session could not be asked about, in words: the server cannot be reached, or it
   * refused this address. Not "no session": a token would not help, so the token page says this.
   */
  readonly problem = signal<string | null>(null)
  private readonly router = inject(Router)

  /**
   * The server refused the cookie (the token was rotated, or the session ran out) while a page was
   * open: the token page, and back to where the person was once they are in again.
   */
  expired(): void {
    if (this.state() === NEEDS_TOKEN) return
    this.state.set(NEEDS_TOKEN)
    const next = this.router.url
    if (!next.startsWith('/login')) void this.router.navigate(['/login'], { queryParams: { next } })
  }

  /**
   * Is there a session? Only a 401 means there is none. Any other failure (no server, a host it
   * does not allow, a 500) leaves the state unknown and says why in `problem`.
   */
  async ensure(): Promise<SessionState> {
    if (this.state() === 'open') return 'open'
    try {
      const response = await fetch('/api/session', { credentials: 'same-origin' })
      if (response.ok) this.opened()
      else if (response.status === UNAUTHORIZED) this.state.set(NEEDS_TOKEN)
      else this.problem.set(describeError(await refused(response)))
    } catch (error) {
      this.problem.set(describeError(error))
    }
    return this.state()
  }

  /** True: signed in. False: the token is not this install's. Anything else is thrown. */
  login(token: string): Promise<boolean> {
    return this.open({ token })
  }

  /** As `login`, with the one-time code of `kammacron open`. */
  loginWithCode(code: string): Promise<boolean> {
    return this.open({ code })
  }

  private opened(): void {
    this.state.set('open')
    this.problem.set(null)
  }

  /**
   * False only when the server refused the credential (401). A server that cannot be reached
   * rejects as `fetch` does, and any other answer as a `SessionAnswerError`: the page then says
   * what happened instead of blaming the token.
   */
  private async open(credential: { token: string } | { code: string }): Promise<boolean> {
    const response = await fetch('/api/session', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(credential),
    })
    if (response.ok) {
      this.opened()
      return true
    }
    if (response.status !== UNAUTHORIZED) throw await refused(response)
    this.state.set(NEEDS_TOKEN)
    return false
  }
}
