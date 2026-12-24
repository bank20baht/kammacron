import { runService } from '../src/effect/run'
import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { processStart } from '../src/process'
import { readLock, startServer, type ServerLock } from '../src/server'
import { unload } from '../src/service'
import { setup, type SetupDeps } from '../src/setup'
import { must } from './helpers'

const lock = (pid: number, port = 7420): ServerLock => ({
  pid,
  port,
  host: '127.0.0.1',
  started_at: '2026-11-30T00:00:00.000Z',
})

/** A machine where installing brings up pid 2; `over` changes what a test is about. */
const machine = (over: Partial<SetupDeps> = {}, before: ServerLock | null = null) => {
  const said: string[] = []
  const done: string[] = []
  let now = before
  const deps: SetupDeps = {
    installed: () => Promise.resolve(false),
    lock: () => Promise.resolve(now),
    install: () => {
      done.push('install')
      now = lock(2)
      return Promise.resolve(['Installed the service'])
    },
    answers: () => Promise.resolve(true),
    missing: () => Promise.resolve([]),
    open: () => {
      done.push('open')
      return Promise.resolve()
    },
    say: (line) => said.push(line),
    logFile: '/data/logs/server.log',
    waitMs: 0,
    ...over,
  }
  return { deps, said, done }
}

/** What `setup` fails with. */
const failure = (deps: SetupDeps) =>
  setup(deps).then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )

describe('kammacron setup', () => {
  test('installs the service, waits for it to answer, then opens the web app', async () => {
    const { deps, said, done } = machine()
    await setup(deps)
    expect(done).toEqual(['install', 'open'])
    expect(said).toEqual([
      'Installed the service',
      'kammacron is running on port 7420, and starts again at login.',
    ])
  })

  test('with nobody at a terminal it says how to open it; missing tools are named', async () => {
    const { deps, said } = machine({ open: null, missing: () => Promise.resolve(['claude']) })
    await setup(deps)
    expect(said.slice(-2)).toEqual([
      'warning: not on this PATH: claude. The worker will not find them.',
      'Open it: kammacron open',
    ])
  })

  test('one running by hand is refused before anything is installed', async () => {
    const { deps, done } = machine({}, lock(9, 7500))
    expect(await failure(deps)).toContain('already running (pid 9, port 7500)')
    expect(done).toEqual([])
  })

  test('run again over its own service: reinstalled, and the new process is the one waited for', async () => {
    const { deps, done } = machine({ installed: () => Promise.resolve(true) }, lock(1))
    await setup(deps)
    expect(done).toEqual(['install', 'open'])
  })

  test('a service that never answers: an error with the log, and nothing opened', async () => {
    const { deps, done } = machine({ answers: () => Promise.resolve(false) })
    expect(await failure(deps)).toContain('/data/logs/server.log')
    expect(done).toEqual(['install'])
  })

  test('the process from before still answering is not the new service', async () => {
    const { deps } = machine(
      { installed: () => Promise.resolve(true), install: () => Promise.resolve([]) },
      lock(1),
    )
    expect(await failure(deps)).toContain('did not answer')
  })

  test('it asks again until the service is up', async () => {
    let asked = 0
    const { deps, done } = machine({ answers: () => Promise.resolve(++asked > 2), waitMs: 5000 })
    await setup(deps)
    expect(asked).toBe(3)
    expect(done).toEqual(['install', 'open'])
  })
})

test('a launchd job is waited out before another is put in its place', async () => {
  const asked: string[] = []
  // still there for the first two looks, as while its process stops
  const codes = [0, 0, 0, 113]
  await runService(
    unload('gui/501', ([, verb]) => {
      asked.push(verb ?? '')
      return Promise.resolve({ code: codes.shift() ?? 113, stderr: '' })
    }),
  )
  expect(asked).toEqual(['bootout', 'print', 'print', 'print'])
})

test('files a crash left do not keep it from starting once their pid is another program', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'kammacron-lock-'))
  const other = Bun.spawn(['sleep', '30'])
  try {
    const left = { ...lock(other.pid), process_start: 'Thu Jan  1 00:00:00 2026' }
    await writeFile(join(dataDir, 'server.json'), JSON.stringify(left))
    await mkdir(join(dataDir, '.owner'))
    await writeFile(join(dataDir, '.owner', `${String(other.pid)}-left`), left.process_start)
    expect(await runService(readLock(dataDir))).toBeNull()

    const began = Date.now()
    const handle = await runService(startServer({ port: 0, dataDir, worker: false }))
    expect(Date.now() - began).toBeLessThan(10_000) // it did not wait for the other to go
    // its own is held: by the time it began, and by the pid alone when that is not written down
    const mine = must(await runService(readLock(dataDir)))
    expect(mine.pid).toBe(process.pid)
    expect(mine.process_start).toBe(await runService(processStart(process.pid)))
    await handle.stop()

    const { process_start: _, ...older } = left
    await writeFile(join(dataDir, 'server.json'), JSON.stringify(older))
    expect(await runService(readLock(dataDir))).toEqual(older)
  } finally {
    other.kill()
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('a port someone holds is an error, even one that offers to share it', async () => {
  const held = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    reusePort: true,
    fetch: () => new Response(),
  })
  const dataDir = await mkdtemp(join(tmpdir(), 'kammacron-port-'))
  const failed = await runService(startServer({ port: held.port, dataDir, worker: false })).then(
    async (handle) => {
      await handle.stop()
      return ''
    },
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
  expect(failed).toContain(String(held.port))
  await held.stop(true)
  await rm(dataDir, { recursive: true, force: true })
})

test('a failed lock publication releases the listener and the database for a retry', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'kammacron-start-'))
  const lockPath = join(dataDir, 'server.json')
  try {
    await mkdir(lockPath)
    const options = { port: 0, dataDir, worker: false, databaseUrl: '' }
    const failure: unknown = await runService(startServer(options)).catch((error: unknown) => error)
    expect(failure).toMatchObject({
      _tag: 'FileError',
      path: lockPath,
    })
    await rm(lockPath, { recursive: true })
    const handle = await runService(startServer(options))
    await handle.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})
