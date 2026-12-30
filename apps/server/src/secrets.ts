import { Effect } from 'effect'
import { tryFile, tryParse } from './effect/run'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * `secrets.json` (mode 600) beside the database: the values that must be read back in full. A
 * request's token is compared with this one; the hash in the DB (`api_token_hash`) decides nothing.
 */
export type Secrets = {
  /** The bearer token of `/api` and `/mcp` (also written into the worker's `--mcp-config`). */
  api_token: string
  /** The value of the web session cookie. */
  session_secret: string
  /** What each project's webhook secret is made from: rotating the API token leaves them be. */
  hook_key: string
}

/** As the file may hold them: one from before webhooks had a key of their own lacks it. */
type StoredSecrets = Omit<Secrets, 'hook_key'> & Partial<Pick<Secrets, 'hook_key'>>

export const newToken = () => randomBytes(32).toString('base64url')

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** Constant-time equality of two strings (by their SHA-256, so lengths never leak either). */
export const sameSecret = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

export const secretsPath = (dataDir: string) => join(dataDir, 'secrets.json')

export const readSecrets = Effect.fn('secrets.readSecrets')(function* (path: string) {
  const text = yield* tryFile('read', path, () => readFile(path, 'utf8')).pipe(
    Effect.catch((error) => (error.code === 'ENOENT' ? Effect.succeed(null) : Effect.fail(error))),
  )
  if (text === null) return null
  return yield* tryParse(path, () => JSON.parse(text) as StoredSecrets)
})

/** Written to a temp file at 600 then renamed, so a crash never leaves half a file. */
export const writeSecrets = Effect.fn('secrets.writeSecrets')(function* (
  path: string,
  secrets: Secrets,
) {
  yield* tryFile('mkdir', dirname(path), () =>
    mkdir(dirname(path), { recursive: true, mode: 0o700 }),
  )
  const tmp = `${path}.${String(process.pid)}.tmp`
  yield* tryFile('writeFile', tmp, () =>
    writeFile(tmp, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 }),
  )
  yield* tryFile('chmod', tmp, () => chmod(tmp, 0o600))
  yield* tryFile('rename', tmp, () => rename(tmp, path))
})
