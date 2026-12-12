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
