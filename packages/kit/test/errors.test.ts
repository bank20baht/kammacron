import { describe, expect, test } from 'bun:test'

import { describeError } from '../src/errors'

describe('describeError', () => {
  test('reads the body ngx-eden wraps', () => {
    expect(describeError({ status: 404, value: { message: 'Not found' } })).toBe('Not found')
    expect(describeError({ status: 422, value: { summary: 'Expected string' } })).toBe(
      'Expected string',
    )
  })

  test('reads the body of an HttpErrorResponse', () => {
    expect(
      describeError({ status: 404, error: { message: 'Gone' }, message: 'Http failure' }),
    ).toBe('Gone')
    expect(describeError({ status: 0, message: 'Http failure response: 0 Unknown Error' })).toBe(
      'The server cannot be reached.',
    )
  })

  test('reads the first issue of a form the server refused', () => {
    const issues = [
      { ref: 'email', message: 'Invalid email' },
      { ref: 'message', message: 'This field is required' },
    ]
    expect(describeError({ status: 422, value: { issues } })).toBe('email: Invalid email')
    expect(describeError({ status: 422, value: { issues: [] } })).toBe(
      'Something went wrong. Try again.',
    )
  })

  test('reads the body of a write the live client was refused', () => {
    // the shape of @20baht/live's LiveMutationError: its own message is not the server's
    class LiveMutationError extends Error {
      constructor(
        readonly status: number,
        readonly body: unknown,
      ) {
        super(`the write answered ${String(status)}`)
        this.name = 'LiveMutationError'
      }
    }
    expect(
      describeError(
        new LiveMutationError(409, { code: 'CARD_TAKEN', message: 'Run 12 has this card' }),
      ),
    ).toBe('Run 12 has this card')
    expect(describeError(new LiveMutationError(422, { summary: 'Expected number' }))).toBe(
      'Expected number',
    )
    // no body to read (a proxy's page, nothing at all): the client's own words
    expect(describeError(new LiveMutationError(502, '<html><body>Bad gateway</body></html>'))).toBe(
      'the write answered 502',
    )
    expect(describeError(new LiveMutationError(500, null))).toBe('the write answered 500')
  })

  test('a request that reached no server says so, whichever client made it', () => {
    // what fetch rejects with, browser by browser
    for (const words of [
      'Failed to fetch',
      'Load failed',
      'NetworkError when attempting to fetch resource.',
      'fetch failed',
    ])
      expect(describeError(new TypeError(words))).toBe('The server cannot be reached.')
    // a mistake in the page is not the network's
    expect(describeError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(
      "Cannot read properties of undefined (reading 'id')",
    )
    // an answer with a status came from a server
    expect(describeError(Object.assign(new TypeError('Failed to fetch'), { status: 503 }))).toBe(
      'Failed to fetch',
    )
  })

  test('reads a plain Error and falls back', () => {
    expect(describeError(new Error('boom'))).toBe('boom')
    expect(describeError({ status: 0 })).toBe('The server cannot be reached.')
    expect(describeError({ status: 500, value: 'oops' })).toBe('Something went wrong. Try again.')
    expect(describeError(null)).toBe('Something went wrong. Try again.')
  })
})
