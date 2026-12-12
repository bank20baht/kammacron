import { test, expect } from 'bun:test'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'

test('help never executes a command and typos fail', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cli-'))
  try {
    for (const [name, code] of [
      ['pause', 0],
      ['resuem', 2],
    ] as const) {
      const proc = Bun.spawn(
        [
          process.execPath,
          '--no-env-file',
          join(import.meta.dir, '../src/cli.ts'),
          name,
          ...(code ? [] : ['--help']),
          '--data-dir',
          dir,
        ],
        { stdout: 'pipe', stderr: 'pipe' },
      )
      expect(await proc.exited).toBe(code)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

import { parse, helpFor } from '../src/cli/args'
import { table } from '../src/cli/output'
test('help, argument errors and safe output', () => {
  expect(helpFor('start')).toContain('--no-worker')
  expect(parse(['status', '--json']).values.json).toBe(true)
  expect(() => parse(['status', '--host', 'localhost'])).toThrow('Unexpected')
  expect(() => parse(['status', 'extra'])).toThrow('Usage')
  expect(
    table([
      ['ID', 'Name'],
      [1, 'a\nb'],
    ]),
  ).toContain('a b')
})
