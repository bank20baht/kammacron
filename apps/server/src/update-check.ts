/**
 * Is there a newer kammacron on npm? Asked at most once a day, remembered in the data dir, and
 * silent when it cannot be known. `KAMMACRON_NO_UPDATE_CHECK=1` stops the asking.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { DEV_VERSION } from './version'

const LATEST_URL = 'https://registry.npmjs.org/kammacron/latest'
const DAY_MS = 24 * 60 * 60_000
const TIMEOUT_MS = 2000
/** What is printed and copied is a version and nothing else, whatever the answer says. */
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

export type UpdateStatus = {
  current: string
  /** The newest release known; null when not checked or not known. */
  latest: string | null
  available: boolean
}

type Remembered = { checked_at: number; latest: string | null }

export type UpdateCheck = {
  dataDir: string
  current: string
  /** Ask now, whatever was remembered (`kammacron update`). */
  force?: boolean
  env?: Record<string, string | undefined>
  now?: number
  ask?: () => Promise<unknown>
}

const askNpm = async (): Promise<unknown> => {
  const response = await fetch(LATEST_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  return response.ok ? response.json() : undefined
}

const remembered = async (file: string): Promise<Remembered | null> => {
  try {
    const value = JSON.parse(await readFile(file, 'utf8')) as Remembered
    return typeof value.checked_at === 'number' ? value : null
  } catch {
    return null
  }
}

const releaseOf = (value: unknown): string | null =>
  typeof value === 'string' && VERSION.test(value) ? value : null

const latestRelease = async (check: UpdateCheck): Promise<string | null> => {
  const { dataDir, force = false, now = Date.now(), ask = askNpm } = check
  const file = join(dataDir, 'update-check.json')
  const before = await remembered(file)
  if (!force && before && now - before.checked_at < DAY_MS) return releaseOf(before.latest)
  let latest: string | null = null
  try {
    latest = releaseOf(((await ask()) as { version?: unknown } | undefined)?.version)
  } catch {
    // offline, or npm is down: what was known stays, and tomorrow asks again
  }
  latest ??= releaseOf(before?.latest)
  // a data dir that is not there yet is not made for this
  await writeFile(file, JSON.stringify({ checked_at: now, latest }), { mode: 0o600 }).catch(
    () => undefined,
  )
  return latest
}

export const updateStatus = async (check: UpdateCheck): Promise<UpdateStatus> => {
  const { current, env = process.env } = check
  const off = current === DEV_VERSION || Boolean(env['KAMMACRON_NO_UPDATE_CHECK'])
  const latest = off ? null : await latestRelease(check)
  return { current, latest, available: latest !== null && Bun.semver.order(latest, current) > 0 }
}

/** How this copy was installed, from where its entry is: it says how it is updated. */
export type Install = 'bun-global' | 'bunx' | 'binary' | 'source' | 'other'

export const installOf = (entry: string): Install => {
  const path = entry.replace(/\\/g, '/')
  if (path.startsWith('/$bunfs/') || path.startsWith('B:/~BUN/')) return 'binary'
  if (/\/\.bun\/install\/cache\/|\/bunx-/.test(path)) return 'bunx'
  if (path.includes('/install/global/node_modules/kammacron/')) return 'bun-global'
  if (path.endsWith('/apps/server/src/cli.ts')) return 'source'
  return 'other'
}

/** What a person does where `kammacron update` cannot do it for them. */
export const UPDATE_BY_HAND: Record<Exclude<Install, 'bun-global'>, string> = {
  bunx: 'This copy runs from bunx. Run the new one: bunx kammacron@latest start',
  binary: 'This is the single-file binary: build or download the new one and replace this file.',
  source: 'This is a source checkout: git pull && bun install',
  other: 'Update it the way it was installed, for example: npm install -g kammacron@latest',
}
