import { runService } from '../src/effect/run'
import { test, expect } from 'bun:test'
import { join } from 'node:path'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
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
/** The CLI as a person runs it, against the data dir: how it ended and what it wrote. */
const exitOf = async (dataDir: string, ...args: string[]) => {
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
  return { code, stdout: stdout.trim(), stderr: stderr.trim() }
}
const runCli = async (dataDir: string, ...args: string[]) => {
  const { code, stdout, stderr } = await exitOf(dataDir, ...args)
  if (code) throw new Error(args.join(' ') + ' ' + stderr)
  return stdout
}

test('terminal workflow uses the authenticated HTTP server', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cli-'))
  const handle = await runService(
    startServer({ dataDir: dir, port: 0, worker: false, databaseUrl: '' }),
  )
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
    // made a URL check, a command that ran over SSH leaves its host behind
    const every = ['--every', '1h', '-q']
    const remote = await cli('cron', 'add', 'up', '--command', 'uptime', '--ssh', 'web-1', ...every)
    await cli('cron', 'edit', remote, '--url', 'https://example.com')
    expect(JSON.parse(await cli('cron', 'show', remote, '--json'))).toMatchObject({
      command: null,
      ssh_host: null,
      url: 'https://example.com',
    })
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

import { identityProof } from '../src/auth'
import { connect, proves } from '../src/cli/client'
import { CliError } from '../src/cli/errors'
import { writeSecrets, secretsPath } from '../src/secrets'

/** A data dir that says a server of ours is at `port`: this process stands in for its pid. */
const installAt = async (port: number, token = 'the-token') => {
  const dir = await mkdtemp(join(tmpdir(), 'cli-'))
  await Bun.write(
    join(dir, 'server.json'),
    JSON.stringify({ pid: process.pid, host: '127.0.0.1', port, started_at: '2026-12-25' }),
  )
  await runService(
    writeSecrets(secretsPath(dir), { api_token: token, session_secret: 's', hook_key: 'h' }),
  )
  return dir
}
/** A port nothing listens on: one that was just given back. */
const freePort = async () => {
  const server = Bun.serve({ port: 0, fetch: () => new Response('') })
  const port = server.port ?? 0
  await server.stop(true)
  return port
}
const refused = (dir: string) =>
  runService(connect(dir))
    .then((client) => runService(client.request('get', 'status')))
    .catch((error: unknown) => error)

test('a server that does not answer is unavailable (3); one that is not ours is not trusted (5)', async () => {
  const dirs: string[] = []
  const asked: string[] = []
  let followed = 0
  const elsewhere = Bun.serve({
    port: 0,
    fetch: () => {
      followed++
      return Response.json({ proof: 'made up' })
    },
  })
  const answers = (answer: () => Response) =>
    Bun.serve({
      port: 0,
      fetch: (request) => {
        asked.push(new URL(request.url).pathname)
        return answer()
      },
    })
  const others = [
    answers(() => new Response('<html>another program</html>')),
    answers(() => Response.json({ proof: 'made up' })),
    answers(() => Response.json(null)),
    answers(() => new Response('busy', { status: 503 })),
    answers(() => Response.redirect(`http://127.0.0.1:${String(elsewhere.port)}/`)),
  ]
  try {
    const gone = await installAt(await freePort())
    dirs.push(gone)
    const unavailable = await refused(gone)
    expect(unavailable).toBeInstanceOf(CliError)
    expect(unavailable).toMatchObject({ code: 3 })
    expect((unavailable as CliError).message).toContain('did not answer')
    expect((await exitOf(gone, 'status')).code).toBe(3)

    for (const other of others) {
      const dir = await installAt(other.port ?? 0)
      dirs.push(dir)
      const untrusted = await refused(dir)
      expect(untrusted).toBeInstanceOf(CliError)
      expect(untrusted).toMatchObject({ code: 5 })
      expect(await proves(`http://127.0.0.1:${String(other.port)}`, 'the-token')).toBe(false)
    }
    // the token went to none of them: each was asked who it is and nothing after, a redirect not followed
    expect([...new Set(asked)]).toEqual(['/api/identity'])
    expect(followed).toBe(0)
    const { code, stderr } = await exitOf(dirs[1] ?? '', 'status')
    expect(code).toBe(5)
    expect(stderr).toContain('Could not verify')
  } finally {
    for (const server of [elsewhere, ...others]) await server.stop(true)
    for (const dir of dirs) await rm(dir, { recursive: true, force: true })
  }
}, 30000)

test('a server that proves it holds the token is asked, with the token', async () => {
  const seen: (string | null)[] = []
  const ours = Bun.serve({
    port: 0,
    fetch: (request) => {
      const url = new URL(request.url)
      if (url.pathname === '/api/identity')
        return Response.json({
          proof: identityProof('the-token', url.searchParams.get('nonce') ?? ''),
        })
      seen.push(request.headers.get('authorization'))
      return Response.json({ worker_enabled: false })
    },
  })
  const dir = await installAt(ours.port ?? 0)
  try {
    const client = await runService(connect(dir))
    expect(await runService(client.request('get', 'status'))).toMatchObject({
      worker_enabled: false,
    })
    expect(seen).toEqual(['Bearer the-token'])
    expect(await proves(client.url, 'the-token')).toBe(true)
    expect(await proves(client.url, 'another-token')).toBe(false)
  } finally {
    await ours.stop(true)
    await rm(dir, { recursive: true, force: true })
  }
})

test('a directory whose name gives no slug asks for one, before anything is sent', async () => {
  // the server is not there: nothing below may need it
  const dir = await installAt(await freePort())
  try {
    for (const name of ['งาน', '---', '(!)']) {
      const path = join(dir, name)
      await mkdir(path)
      const none = await exitOf(dir, 'init', '--path', path)
      expect(none.code).toBe(2)
      expect(none.stderr).toContain('gives no slug')
      expect(none.stderr).toContain(`kammacron init <slug> --path ${path}`)
      // with one passed, the directory may be named anything
      const given = await exitOf(dir, 'project', 'add', 'work', '--path', path, '--dry-run', '--json') // prettier-ignore
      expect(given.code).toBe(0)
      expect(JSON.parse(given.stdout)).toEqual({ slug: 'work', name: 'work', repo_path: path })
    }
    // a name with letters in it makes its own, and the command goes on to the server (not there: 3)
    await mkdir(join(dir, 'My Shop'))
    const made = await exitOf(dir, 'init', '--path', join(dir, 'My Shop'))
    expect(made.code).toBe(3)
    expect(made.stderr).toContain('did not answer')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 30000)
