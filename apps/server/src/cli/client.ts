import { tryNet, runService } from '../effect/run'
import { Effect } from 'effect'
import type { App } from '../app'
import { identityProof } from '../auth'
import { newToken, readSecrets, sameSecret, secretsPath } from '../secrets'
import { clientHost, readLock, type ServerLock } from '../server'
import { CliError } from './errors'

export const urlOf = (lock: ServerLock) => `http://${clientHost(lock.host)}:${String(lock.port)}`

/** The proof in an answer to `/api/identity`; anything else (a web page, an error) has none. */
const proofIn = (answer: string): unknown => {
  try {
    return (JSON.parse(answer) as { proof?: unknown } | null)?.proof
  } catch {
    return undefined
  }
}

/**
 * Who answers at `url`, asked before the token is sent there: `ours` holds this install's token,
 * `other` answered and does not (another program on the port, another install), `unreachable`
 * did not answer at all (stopped, or too busy to in time). The last is no question of trust.
 */
const identify = Effect.fn('client.identify')(function* (url: string, token: string) {
  const nonce = newToken()
  // `manual`: a redirect is an answer of something else, read as one and never followed
  const answer = yield* tryNet(url, () =>
    fetch(`${url}/api/identity?nonce=${nonce}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    }).then((response) => response.text()),
  ).pipe(Effect.orElseSucceed(() => null))
  // refused, timed out, or cut off before the end of what it was saying
  if (answer === null) return 'unreachable' as const
  const proof = proofIn(answer)
  const held = typeof proof === 'string' && sameSecret(proof, identityProof(token, nonce))
  return held ? ('ours' as const) : ('other' as const)
})
export const proves = async (url: string, token: string) =>
  (await runService(identify(url, token))) === 'ours'

type Routes = App['~Routes']['api']
type Wire<T> = T extends Date ? string : T extends object ? { [K in keyof T]: Wire<T[K]> } : T
type ResolvePath<T, P extends string> = P extends `${infer K}/${infer Tail}`
  ? ResolvePath<T[K & keyof T], Tail>
  : T[P & keyof T]
type Endpoint<P extends string, M extends string> = ResolvePath<Routes, `${P}/${M}`>
type Result<T> = T extends { response: { 200: infer Value } } ? Wire<Value> : never
type Input<T> = T extends { body: infer Body } ? Body : never
type Params<T> = T extends { query: infer Q } ? Q : never

const exitCode = (status: number) => {
  if (status === 401 || status === 403) return 5
  if (status === 404) return 4
  if (status === 409) return 6
  if (status === 400 || status === 422) return 2
  return 1
}

/** Verify the listener before sending a credential, including after a restart during --watch. */
export const connect = Effect.fn('client.connect')(function* (dataDir: string) {
  const lock = yield* readLock(dataDir)
  if (!lock)
    return yield* Effect.fail(
      new CliError(
        3,
        `kammacron is not running (data dir ${dataDir}). Run kammacron start or setup`,
      ),
    )
  const secrets = yield* readSecrets(secretsPath(dataDir))
  if (!secrets) return yield* Effect.fail(new CliError(5, 'No local credentials in ' + dataDir))
  const url = urlOf(lock)
  const token = secrets.api_token
  const request = <P extends string, M extends 'get' | 'post' | 'patch' | 'delete'>(
    method: M,
    path: P,
    options: {
      id?: number
      body?: Input<Endpoint<P, M>>
      query?: Params<Endpoint<P, M>>
      requestKey?: string
    } = {},
  ) =>
    Effect.gen(function* () {
      const answering = yield* identify(url, token)
      // 3: not there to ask (start it, or wait for it); 5: there, and not to be trusted with the token
      if (answering === 'unreachable')
        return yield* Effect.fail(
          new CliError(3, `kammacron at ${url} did not answer. Is it running, or busy?`),
        )
      if (answering === 'other')
        return yield* Effect.fail(
          new CliError(5, 'Could not verify the kammacron server at ' + url),
        )
      const target = new URL('/api/' + path.replace(':id', String(options.id)), url)
      for (const [k, v] of Object.entries(options.query ?? {}))
        if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')
          target.searchParams.set(k, String(v))
      const response = yield* tryNet(url, () =>
        fetch(target, {
          method: method.toUpperCase(),
          redirect: 'error',
          signal: AbortSignal.timeout(30000),
          headers: {
            authorization: 'Bearer ' + token,
            ...(options.requestKey ? { 'idempotency-key': options.requestKey } : {}),
            ...(options.body ? { 'content-type': 'application/json' } : {}),
          },
          ...(options.body ? { body: JSON.stringify(options.body) } : {}),
        }),
      ).pipe(Effect.mapError(() => new CliError(3, 'Could not reach ' + url)))
      if (!response.ok) {
        const error = (yield* tryNet(url, () => response.json()).pipe(
          Effect.orElseSucceed(() => null),
        )) as { message?: string } | null
        return yield* Effect.fail(
          new CliError(
            exitCode(response.status),
            error?.message ?? `${path} failed (HTTP ${String(response.status)})`,
          ),
        )
      }
      return yield* tryNet(url, () => response.json() as Promise<Result<Endpoint<P, M>>>)
    })
  return { request, lock, token, url }
})
export type Client = Effect.Success<ReturnType<typeof connect>>
