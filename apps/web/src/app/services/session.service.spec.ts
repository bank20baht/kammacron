import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { describeError } from '@kammacron/kit'

import { SessionService } from './session.service'

describe('a session that ran out under an open page', () => {
  const setup = (url: string) => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] })
    const router = TestBed.inject(Router)
    vi.spyOn(router, 'url', 'get').mockReturnValue(url)
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true)
    return { session: TestBed.inject(SessionService), navigate }
  }

  it('goes to the token page once, keeping where the person was', () => {
    const { session, navigate } = setup('/board/3')
    session.expired()
    session.expired() // the stream and a request both say so
    expect(session.state()).toBe('needs-token')
    expect(navigate).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { next: '/board/3' } })
  })

  it('stays on the token page when already there', () => {
    const { session, navigate } = setup('/login?next=%2Fboard')
    session.expired()
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe('asking whether there is a session', () => {
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const setup = (fetched: () => Promise<Response>) => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] })
    vi.stubGlobal('fetch', vi.fn().mockImplementation(fetched))
    return TestBed.inject(SessionService)
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('a 401 is the one answer that means "no session"', async () => {
    const session = setup(() => Promise.resolve(answer(401, { code: 'TOKEN_NEEDED' })))
    expect(await session.ensure()).toBe('needs-token')
    expect(session.problem()).toBeNull()
  })

  it('an address the server refuses is not a missing token: the server’s words are kept', async () => {
    const session = setup(() =>
      Promise.resolve(
        answer(421, { code: 'HOST_NOT_ALLOWED', message: 'this host is not allowed' }),
      ),
    )
    expect(await session.ensure()).toBe('unknown')
    expect(session.problem()).toBe('this host is not allowed')
  })

  it('a server that cannot be reached says so, and nothing is thrown at the router', async () => {
    const session = setup(() => Promise.reject(new TypeError('Failed to fetch')))
    expect(await session.ensure()).toBe('unknown')
    expect(session.problem()).toBe('The server cannot be reached.')
  })

  it('a session that is there clears what was said before', async () => {
    let up = false
    const session = setup(() =>
      up
        ? Promise.resolve(answer(200, { ok: true }))
        : Promise.reject(new TypeError('Load failed')),
    )
    await session.ensure()
    up = true
    expect(await session.ensure()).toBe('open')
    expect(session.problem()).toBeNull()
  })

  it('signing in: false for a refused token only, the rest is thrown with the server’s words', async () => {
    let next = answer(403, { code: 'ORIGIN_NOT_ALLOWED', message: 'cross-origin request refused' })
    const session = setup(() => Promise.resolve(next))
    const error: unknown = await session.login('right').catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 403 })
    expect(describeError(error)).toBe('cross-origin request refused')
    // refused for the address, not the token: nothing says a token is needed
    expect(session.state()).toBe('unknown')

    next = answer(401, { code: 'BAD_TOKEN', message: 'wrong or expired' })
    expect(await session.login('nope')).toBe(false)
    expect(session.state()).toBe('needs-token')

    next = answer(200, { ok: true })
    expect(await session.loginWithCode('abc')).toBe(true)
    expect(session.state()).toBe('open')
  })
})
