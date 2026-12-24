import { open, readdir, stat, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'

import { Effect } from 'effect'

import { tryFile } from '../effect/run'

/**
 * Reading what Claude Code and Codex keep on disk: their JSON files, and the session files they
 * append a line at a time to (megabytes each, and a page asks every few seconds, so never a whole
 * one: its first line, its last bytes, or what was added since it was read). None of it is a
 * published format: what does not read is left out, never an error.
 */

export const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/** A JSON file's value; null when it is not there or does not read (one half written, say). */
export const readJson = Effect.fnUntraced(function* (path: string) {
  return yield* tryFile('read', path, () => Bun.file(path).json() as Promise<unknown>).pipe(
    Effect.orElseSucceed(() => null),
  )
})

/** How much of a session file's end is read at once. */
export const TAIL_BYTES = 512 * 1024

const NEWLINE = 0x0a

/** The last bytes of a file (`TAIL_BYTES` when not said): a session's newest lines are at its end. */
export const tail = Effect.fnUntraced(function* (path: string, bytes?: number) {
  return yield* tryFile('read', path, async () => {
    const file = await open(path, 'r')
    try {
      const { size } = await file.stat()
      const start = Math.max(0, size - (bytes ?? TAIL_BYTES))
      const buffer = Buffer.alloc(size - start)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start)
      return buffer.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
  })
})

/** A session file's first line is tens of kilobytes; one with no line end in this much is not one. */
const HEAD_BYTES = 64 * 1024
const HEAD_MAX = 16 * HEAD_BYTES

/** A file's first line, read a little at a time; null when it has none within `HEAD_MAX`. */
export const firstLine = Effect.fnUntraced(function* (path: string) {
  return yield* tryFile('read', path, async () => {
    const file = await open(path, 'r')
    try {
      const parts: Buffer[] = []
      for (let at = 0; at < HEAD_MAX; at += HEAD_BYTES) {
        const buffer = Buffer.alloc(HEAD_BYTES)
        const { bytesRead } = await file.read(buffer, 0, HEAD_BYTES, at)
        const chunk = buffer.subarray(0, bytesRead)
        const end = chunk.indexOf(NEWLINE)
        parts.push(end === -1 ? chunk : chunk.subarray(0, end))
        // the line's end, or the file's: a short file with no newline is its own first line
        if (end !== -1 || bytesRead < HEAD_BYTES) return Buffer.concat(parts).toString('utf8')
      }
      return null
    } finally {
      await file.close()
    }
  })
})

/**
 * The whole lines in a file's bytes from `start` to `end`. `aligned`: a line begins at `start`;
 * otherwise the bytes up to the first newline are the end of a line cut in two, and are left out.
 * A last line with no newline yet is still being written: `next` is where it begins, so the read
 * after this one takes it whole. `head` is where the first whole line begins, null when no line
 * begins or ends in these bytes (they are the middle of one).
 */
export const linesBetween = Effect.fnUntraced(function* (
  file: FileHandle,
  start: number,
  end: number,
  aligned: boolean,
) {
  const buffer = Buffer.alloc(Math.max(0, end - start))
  // an open file has no name here: the error says which descriptor
  const { bytesRead } = yield* tryFile('read', `fd ${String(file.fd)}`, () =>
    file.read(buffer, 0, buffer.length, start),
  )
  const data = buffer.subarray(0, bytesRead)
  const cut = aligned ? -1 : data.indexOf(NEWLINE)
  if (!aligned && cut === -1)
    return { lines: [] as string[], head: null, next: start + data.length, aligned: false }
  const from = cut + 1
  const last = data.lastIndexOf(NEWLINE)
  const lines =
    last < from
      ? []
      : data
          .subarray(from, last + 1)
          .toString('utf8')
          .split('\n')
          .filter((line) => line.trim() !== '')
  return { lines, head: start + from, next: start + Math.max(from, last + 1), aligned: true }
})

/** A folder's entries of one shape (`2026`, `12`), newest name first; none when it is missing. */
const named = Effect.fnUntraced(function* (dir: string, shape: RegExp) {
  const names = yield* tryFile('list', dir, () => readdir(dir)).pipe(
    Effect.orElseSucceed(() => [] as string[]),
  )
  return names
    .filter((name) => shape.test(name))
    .sort()
    .reverse()
})

const YEAR = /^\d{4}$/
const MONTH_OR_DAY = /^\d{2}$/

/**
 * The newest day folders there are under `sessions/YYYY/MM/DD`, whichever month and year each is
 * in: on the first of January the days before it are last year's, and still the newest.
 */
const newestDays = Effect.fn('agent-files.newestDays')(function* (root: string, days: number) {
  const out: string[] = []
  for (const year of yield* named(root, YEAR))
    for (const month of yield* named(join(root, year), MONTH_OR_DAY))
      for (const day of yield* named(join(root, year, month), MONTH_OR_DAY)) {
        if (out.length >= days) return out
        out.push(join(root, year, month, day))
      }
  return out
})

/**
 * A session's file stays in the folder of the day it began, however long it is written to: two
 * weeks of days with sessions reach one begun days ago and still going.
 */
const RECENT_DAYS = 14

/**
 * The session files of the newest `days` days that have any (`RECENT_DAYS` when not said), newest
 * written first.
 */
export const recentSessions = Effect.fn('agent-files.recentSessions')(function* (
  root: string,
  days?: number,
) {
  const files: { path: string; mtime: number }[] = []
  for (const dir of yield* newestDays(root, days ?? RECENT_DAYS)) {
    const names = (yield* tryFile('list', dir, () => readdir(dir)).pipe(
      Effect.orElseSucceed(() => [] as string[]),
    )).filter((name) => name.endsWith('.jsonl'))
    const found = yield* Effect.all(
      names.map((name) => {
        const path = join(dir, name)
        // gone since the folder was listed, or a link to nothing: left out, the others stay
        return tryFile('stat', path, () => stat(path)).pipe(
          Effect.orElseSucceed(() => null),
          Effect.map((info) => (info ? [{ path, mtime: info.mtimeMs }] : [])),
        )
      }),
      { concurrency: 'unbounded' },
    )
    files.push(...found.flat())
  }
  return files.sort((a, b) => b.mtime - a.mtime)
})
