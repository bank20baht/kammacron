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
  expect(() => parse(['start', '--port', '65536'])).toThrow('port')
  expect(() => parse(['setup', '--port', '0'])).toThrow('port')
  expect(parse(['start', '--port', '0']).values.port).toBe('0')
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

import { startServer } from '../src/server'
const runCli = async (dataDir: string, ...args: string[]) => {
  const proc = Bun.spawn(
    [
      process.execPath,
      '--no-env-file',
      join(import.meta.dir, '../src/cli.ts'),
      '--data-dir',
      dataDir,
      ...args,
    ],
    { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, KAMMACRON_NO_UPDATE_CHECK: '1' } },
  )
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code) throw new Error(args.join(' ') + ' ' + stderr)
  return stdout.trim()
}

test('terminal workflow uses the authenticated HTTP server', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cli-'))
  const handle = await startServer({ dataDir: dir, port: 0, worker: false, databaseUrl: '' })
  const cli = (...args: string[]) => runCli(dir, ...args)
  try {
    expect(JSON.parse(await cli('status', '--json'))).toMatchObject({ worker_enabled: false })
    await cli('init', 'example', '--path', dir)
    const id = await cli('card', 'add', 'Test', '--quiet')
    const next = await cli('card', 'add', 'Review', '--quiet')
    await cli('card', 'block', next, '--by', id)
    expect(await cli('card', 'list', '--blocked', '-q')).toBe(next)
    await cli('card', 'done', id)
    expect(await cli('card', 'list', '--blocked', '-q')).toBe('')
    expect(await cli('board')).toContain('Review')
    const job = await cli('cron', 'add', 'tests', '--command', 'true', '--every', '5m', '-q')
    await cli('cron', 'disable', job)
    expect(await cli('cron', 'list')).toContain('off')
    expect(await cli('cron', 'history', job, '--json')).toBe('[]')
    expect(await cli('run', 'list', '--json')).toBe('[]')
    await cli('worker', 'pause')
    expect(JSON.parse(await cli('status', '--json'))).toMatchObject({ paused: true })
    await cli('resume')
    await cli('cron', 'add', 'Weekly', '--cron', '@weekly', '--create-card', 'Check backups')
    const file = join(dir, 'schedule.yaml')
    await Bun.write(file, await cli('export'))
    expect(await cli('validate', '--file', file)).toContain('Valid')
    expect(await cli('plan', '--file', file)).toContain('unchanged')
  } finally {
    await handle.stop()
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)

import { frame, completion } from '../src/cli/terminal'

test('terminal fits compact and full boards and completes subcommands', () => {
  const state = { column: 1, row: 0, details: false, quit: false }
  const b = { project: 'Demo', cards: [] }
  expect(frame(b, state, 48, 10)).toContain('> DOING')
  expect(frame(b, state, 120, 10)).toContain('REVIEW')
  for (const shell of ['bash', 'zsh', 'fish']) expect(completion(shell)).toContain('explain')
})
