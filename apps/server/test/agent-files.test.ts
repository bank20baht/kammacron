import { runService } from '../src/effect/run'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, open, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { firstLine, linesBetween, readJson, recentSessions } from '../src/services/agent-files'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kammacron-files-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** A session file in the folder of the day it began, last written `age` seconds ago. */
const session = async (day: string, name: string, age = 0) => {
  const dir = join(root, ...day.split('-'))
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${name}.jsonl`)
  await writeFile(path, '{}\n')
  const at = new Date(Date.now() - age * 1000)
  await utimes(path, at, at)
  return path
}

describe('the newest session files', () => {
  test('none where the folder is missing', async () => {
    expect(await runService(recentSessions(join(root, 'nowhere')))).toEqual([])
  })

  test('on the first of January, the days before it are still the newest', async () => {
    const first = await session('2027-01-01', 'new-year', 10)
    const eve = await session('2026-12-31', 'eve', 20)
    const before = await session('2026-12-30', 'before', 30)
    const november = await session('2026-11-30', 'november', 40)
    expect((await runService(recentSessions(root))).map((f) => f.path)).toEqual([
      first,
      eve,
      before,
      november,
    ])
  })

  test('a file still written to is found in the folder of the day it began, days back', async () => {
    // begun on the 20th and written to a moment ago; a session each day since
    const long = await session('2026-12-20', 'long', 0)
    for (const day of ['21', '22', '23', '24']) await session(`2026-12-${day}`, `d${day}`, 60)
    expect((await runService(recentSessions(root)))[0]?.path).toBe(long)
  })

  test('only so many days back, and nothing that is not a day', async () => {
    for (let day = 1; day <= 20; day++)
      await session(`2026-12-${String(day).padStart(2, '0')}`, 'one', 20 - day)
    await mkdir(join(root, '2026', '12', 'notes'), { recursive: true })
    await writeFile(join(root, '2026', '12', 'notes', 'stray.jsonl'), '{}\n')
    await writeFile(join(root, '2026', '.DS_Store'), '')
    const days = (await runService(recentSessions(root))).map((f) => f.path.split('/').at(-2))
    // two weeks of days: the 20th back to the 7th
    expect(days.join(' ')).toBe('20 19 18 17 16 15 14 13 12 11 10 09 08 07')
    expect((await runService(recentSessions(root, 2))).length).toBe(2)
  })

  test('one that cannot be read (a link to nothing) is left out, the others stay', async () => {
    const good = await session('2026-12-24', 'good')
    await symlink(join(root, 'gone.jsonl'), join(root, '2026', '12', '24', 'dangling.jsonl'))
    expect((await runService(recentSessions(root))).map((f) => f.path)).toEqual([good])
  })
})

describe('a session file, never read whole', () => {
  test('its first line, however long the file after it', async () => {
    const path = join(root, 'big.jsonl')
    const head = JSON.stringify({ type: 'session_meta', text: 'x'.repeat(100_000) })
    await writeFile(path, `${head}\n${'y'.repeat(2_000_000)}\n`)
    expect(await runService(firstLine(path))).toBe(head)
  })

  test('a file with no line end is its own first line; one too long to be a line is none', async () => {
    const short = join(root, 'short.jsonl')
    await writeFile(short, '{"type":"session_meta"}')
    expect(await runService(firstLine(short))).toBe('{"type":"session_meta"}')
    const endless = join(root, 'endless.jsonl')
    await writeFile(endless, 'z'.repeat(2_000_000))
    expect(await runService(firstLine(endless))).toBeNull()
    await writeFile(join(root, 'empty.jsonl'), '')
    expect(await runService(firstLine(join(root, 'empty.jsonl')))).toBe('')
  })

  test('whole lines of a part of it, and where the next read goes on', async () => {
    const path = join(root, 'lines.jsonl')
    await writeFile(path, 'one\ntwo\nthree\nfou')
    const file = await open(path, 'r')
    try {
      // from the start: three whole lines, and the fourth is still being written
      expect(await runService(linesBetween(file, 0, 17, true))).toEqual({
        lines: ['one', 'two', 'three'],
        head: 0,
        next: 14,
        aligned: true,
      })
      // from the middle of a line: what is left of it is not a line
      expect(await runService(linesBetween(file, 5, 17, false))).toEqual({
        lines: ['three'],
        head: 8,
        next: 14,
        aligned: true,
      })
      // no line begins or ends in these bytes
      expect(await runService(linesBetween(file, 14, 17, false))).toEqual({
        lines: [],
        head: null,
        next: 17,
        aligned: false,
      })
      // read on from where the last read stopped: the line is not done yet
      expect(await runService(linesBetween(file, 14, 17, true))).toEqual({
        lines: [],
        head: 14,
        next: 14,
        aligned: true,
      })
    } finally {
      await file.close()
    }
  })

  test('a JSON file that does not read is null, not an error', async () => {
    await writeFile(join(root, 'half.json'), '{"pid": 12')
    expect(await runService(readJson(join(root, 'half.json')))).toBeNull()
    expect(await runService(readJson(join(root, 'missing.json')))).toBeNull()
    await writeFile(join(root, 'whole.json'), '{"pid": 12}')
    expect(await runService(readJson(join(root, 'whole.json')))).toEqual({ pid: 12 })
  })
})
