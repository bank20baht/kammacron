import { TestBed } from '@angular/core/testing'
import { describeError } from '@kammacron/kit'

import { LiveService } from './live.service'
import { SessionService } from './session.service'

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('a write sent through the live client', () => {
  const setup = (response: () => Response) => {
    const expired = vi.fn()
    TestBed.configureTestingModule({
      providers: [{ provide: SessionService, useValue: { expired } }],
    })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(response())),
    )
    return { live: TestBed.inject(LiveService).live, expired }
  }
  const move = { method: 'POST', path: '/api/cards/1/move', body: { status: 'done' } } as const

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('ends the session when the server refuses the cookie', async () => {
    // the write is the client's own fetch: the HTTP interceptor never sees its 401
    const { live, expired } = setup(() =>
      answer(401, { code: 'UNAUTHORIZED', message: 'sign in again' }),
    )
    await expect(live.mutate(move)).rejects.toMatchObject({ status: 401 })
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('leaves the session alone for any other refusal, and keeps the server’s words', async () => {
    const { live, expired } = setup(() =>
      answer(409, { code: 'CARD_TAKEN', message: 'Run 12 has this card' }),
    )
    const error: unknown = await live.mutate(move).catch((e: unknown) => e)
    expect(expired).not.toHaveBeenCalled()
    expect(describeError(error)).toBe('Run 12 has this card')
  })

  it('gives back what the server answered when the write goes through', async () => {
    const { live, expired } = setup(() => answer(200, { id: 1, status: 'done' }))
    await expect(live.mutate(move)).resolves.toEqual({ id: 1, status: 'done' })
    expect(expired).not.toHaveBeenCalled()
  })
})
