#!/usr/bin/env -S bun --no-env-file --config=/dev/null
// the flags keep the current folder's .env and bunfig.toml out: they could run code as the owner
import { realpathSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { identityProof, newLoginCode } from './auth'
import { banner } from './banner'
import { newToken, readSecrets, sameSecret, secretsPath } from './secrets'
import {
  clientHost,
  DEFAULT_PORT,
  readLock,
  resolveDataDir,
  startServer,
  type ServerLock,
} from './server'
import {
  installService,
  logFile,
  restartService,
  serviceInstalled,
  uninstallService,
} from './service'
import { setup } from './setup'
import { spin } from './spinner'
import { installOf, UPDATE_BY_HAND, updateStatus } from './update-check'
import { installedVersion } from './version'
import { exec } from './worker/git'

const HELP = `kammacron: a scheduler with a board, on this machine

Usage: kammacron <command> [options]

  setup               run it in the background from now on and open it (--port, --data-dir)
  start               run in the foreground (--port ${String(DEFAULT_PORT)}, --host 127.0.0.1, --data-dir ~/.kammacron, --no-worker)
  open                open the web app in the browser, signed in
  status              is it running, on which port, paused or not, the run going
  pause | resume      stop or restart the worker everywhere (emergency stop)
  token               the \`claude mcp add\` command, with the token
  install-service     run it in the background at login (launchd on macOS, systemd --user on Linux)
  uninstall-service   remove that service
  update              install the latest kammacron and restart the service
  version             the installed version
`

const parse = () =>
  parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      port: { type: 'string' },
      host: { type: 'string' },
      'data-dir': { type: 'string' },
      'no-worker': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
const { values, positionals } = (() => {
  try {
    return parse()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
})()
const command = values.help ? 'help' : (positionals[0] ?? 'help')
if (!values.help && positionals.length > 1) {
  console.error('Unexpected argument', positionals[1])
  process.exit(2)
}
const dataDir = resolveDataDir(values['data-dir'])

const die = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const urlOf = (lock: ServerLock) => `http://${clientHost(lock.host)}:${String(lock.port)}`

/** The running server's base URL and token, or a message saying how to start it. */
const running = async () => {
  const lock = await readLock(dataDir)
  if (!lock)
    return die(
      `kammacron is not running (data dir ${dataDir}). Start it: kammacron setup, or kammacron start`,
    )
  const secrets = await readSecrets(secretsPath(dataDir))
  if (!secrets) return die(`no ${secretsPath(dataDir)}`)
  return { url: urlOf(lock), token: secrets.api_token, lock }
}

/**
 * A lock left by a dead server may point at a port someone else now holds: the listener must prove
 * it knows the token before it is sent one.
 */
const proves = async (url: string, token: string) => {
  const nonce = newToken()
  const proof = await fetch(`${url}/api/identity?nonce=${nonce}`)
    .then(async (r) => ((await r.json()) as { proof?: string }).proof)
    .catch(() => undefined)
  return Boolean(proof) && sameSecret(proof ?? '', identityProof(token, nonce))
}

const verified = async () => {
  const target = await running()
  if (!(await proves(target.url, target.token)))
    die(
      `what answers at ${target.url} is not this kammacron; the token was not sent. Is it running?`,
    )
  return target
}

const api = async (method: string, path: string, body?: unknown) => {
  const { url, token } = await verified()
  const response = await fetch(`${url}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok) die(`${method} ${path}: ${String(response.status)} ${await response.text()}`)
  return response.json() as Promise<unknown>
}

/** Opens the web app in the browser, signed in. */
const openSignedIn = async () => {
  const { url } = await running()
  const { code } = (await api('POST', '/api/session/code')) as { code: string }
  // through a private file, not the opener's arguments, which other accounts can list
  const file = join(dataDir, 'open.html')
  const target = JSON.stringify(`${url}/login#code=${code}`)
  await writeFile(
    file,
    `<!doctype html><title>kammacron</title><script>location.replace(${target})</script>\n`,
    { mode: 0o600 },
  )
  const opener =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  await exec([opener, file], { cwd: '/' })
  console.log(`${url} (not signed in? run \`kammacron token\` and paste the token)`)
  await Bun.sleep(5000) // the browser reads the file in its own time
  await rm(file, { force: true })
}

/** One line when npm has a newer release; nothing when it has not, or cannot be asked. */
const sayIfNewer = async () => {
  const { current, latest, available } = await updateStatus({
    dataDir,
    current: await installedVersion(),
  })
  if (available)
    console.log(`kammacron ${latest ?? ''} is out (this is ${current}). Run: kammacron update`)
}

const update = async () => {
  const install = installOf(Bun.main.startsWith('/$bunfs/') ? Bun.main : realpathSync(Bun.main))
  const now = await installedVersion()
  const { current, latest, available } = await spin('Looking for a newer kammacron', () =>
    updateStatus({ dataDir, current: now, force: true }),
  )
  if (latest !== null && !available) {
    console.log(`kammacron ${current} is the latest`)
    return
  }
  if (install !== 'bun-global') die(UPDATE_BY_HAND[install])
  const r = await spin(`Installing kammacron ${latest ?? 'the latest'}`, () =>
    exec(['bun', 'add', '-g', 'kammacron@latest'], { cwd: '/' }),
  )
  if (r.code !== 0) die(r.stderr)
  console.log(`updated: ${current} → ${latest ?? 'the latest'}`)
  if (await spin('Restarting the service', restartService))
    console.log('The service is restarted on the new version.')
  else if (await readLock(dataDir))
    console.log('kammacron is still running the old version: stop it and `kammacron start` again.')
}

/** How long the sign-in link `start` prints works: long enough to switch to the browser. */
const START_CODE_MS = 10 * 60_000

const which = async (name: string) => {
  const r = await exec(['sh', '-c', `command -v ${name}`], { cwd: '/' })
  return r.code === 0 ? r.stdout.trim() : null
}

/** Installs the service for this copy, with this shell's PATH. */
const installHere = async () => {
  const bun = realpathSync(process.execPath)
  // the compiled binary is its own entry; Bun.main then sits in Bun's embedded filesystem
  const compiled = Bun.main.startsWith('/$bunfs/') || Bun.main.startsWith('B:\\~BUN\\')
  const entry = compiled ? null : realpathSync(Bun.main)
  if (entry !== null && /[/\\](\.bun[/\\]install[/\\]cache|bunx-)/.test(entry))
    die(
      'This copy runs from the bunx cache, which can be cleared. Install it first: bun add -g kammacron, then kammacron setup',
    )
  const port = values.port ? Number(values.port) : DEFAULT_PORT
  if (!Number.isInteger(port)) die(`--port must be a number, not ${values.port ?? ''}`)
  return installService({
    bun,
    entry,
    dataDir,
    port,
    path: process.env['PATH'] ?? '',
    noUpdateCheck: Boolean(process.env['KAMMACRON_NO_UPDATE_CHECK']),
  })
}

const missingTools = async () => {
  const missing = []
  for (const tool of ['git', 'claude', 'codex']) if (!(await which(tool))) missing.push(tool)
  return missing
}

switch (command) {
  case 'start': {
    const port = values.port ? Number(values.port) : undefined
    if (port !== undefined && !Number.isInteger(port))
      die(`--port must be a number, not ${values.port ?? ''}`)
    const handle = await startServer({
      port,
      host: values.host,
      dataDir,
      worker: !values['no-worker'],
    }).catch((error: unknown) => die(error instanceof Error ? error.message : String(error)))
    const v = await installedVersion()
    const top = banner(v)
    if (top) console.log(top)
    console.log(`kammacron ${v} on ${handle.url} (data: ${dataDir})`)
    // a link that signs this browser in, once: only to a person at a terminal, never to a service's
    // log file, and with a one-time code, never the API token
    if (process.stdout.isTTY) {
      const code = newLoginCode(handle.ctx.auth, START_CODE_MS)
      console.log(`open (signs you in, once, within 10 minutes): ${handle.url}/login#code=${code}`)
    }
    const stop = () => {
      // exit however stopping ends, and within 10 s even if something hangs
      setTimeout(() => process.exit(1), 10_000).unref()
      void handle
        .stop()
        .catch((error: unknown) => {
          console.error('kammacron: stopping failed:', error)
        })
        .finally(() => process.exit(0))
    }
    process.on('SIGTERM', stop)
    process.on('SIGINT', stop)
    sayIfNewer().catch(() => undefined) // not awaited: npm is never in the way of starting
    break
  }
  case 'open':
    await openSignedIn()
    break
  case 'status': {
    const lock = await readLock(dataDir)
    if (!lock) {
      console.log(`not running (data dir ${dataDir})`)
      process.exit(3)
    }
    const status = (await api('GET', '/api/status')) as {
      worker_enabled: boolean
      jobs: { id: number; name: string }[]
      paused: boolean
      running: {
        run_id: number
        card_id: number | null
        card_title: string | null
        schedule_name: string | null
      }[]
      review: number
      paused_projects: { name: string; reason: string }[]
    }
    console.log(
      `running: pid ${String(lock.pid)}, http://${lock.host}:${String(lock.port)}, since ${lock.started_at}`,
    )
    console.log(`worker: ${!status.worker_enabled ? 'off' : status.paused ? 'PAUSED' : 'on'}`)
    for (const job of status.jobs) console.log(`  job ${String(job.id)}: ${job.name}`)
    for (const r of status.running)
      console.log(
        `  run ${String(r.run_id)}: ${r.card_id === null ? `schedule ${r.schedule_name ?? ''}` : `#${String(r.card_id)} ${r.card_title ?? ''}`}`,
      )
    for (const p of status.paused_projects) console.log(`  project ${p.name} paused: ${p.reason}`)
    console.log(`review: ${String(status.review)} card${status.review === 1 ? '' : 's'}`)
    await sayIfNewer()
    break
  }
  case 'pause':
  case 'resume':
    await api('PATCH', '/api/settings', { paused: command === 'pause' })
    console.log(
      command === 'pause'
        ? 'paused: no new runs start (a run going now finishes; stop it in the web app)'
        : 'resumed',
    )
    break
  case 'token': {
    const { url, token } = await running()
    console.log(
      `claude mcp add --transport http kammacron ${url}/mcp --header "Authorization: Bearer ${token}"`,
    )
    break
  }
  case 'setup':
    await setup({
      installed: serviceInstalled,
      lock: () => readLock(dataDir),
      install: installHere,
      answers: async (lock) => {
        const secrets = await readSecrets(secretsPath(dataDir))
        return secrets !== null && (await proves(urlOf(lock), secrets.api_token))
      },
      missing: missingTools,
      open: process.stdout.isTTY ? openSignedIn : null,
      say: (line) => {
        console.log(line)
      },
      busy: spin,
      logFile: logFile(dataDir),
    }).catch((error: unknown) => die(error instanceof Error ? error.message : String(error)))
    break
  case 'install-service': {
    for (const line of await installHere()) console.log(line)
    const missing = await missingTools()
    if (missing.length)
      console.log(
        `warning: not on this PATH: ${missing.join(', ')}. The worker will not find them.`,
      )
    break
  }
  case 'uninstall-service':
    for (const line of await uninstallService()) console.log(line)
    break
  case 'update':
    await update()
    break
  case 'version':
    console.log(await installedVersion())
    break
  default: {
    if (command !== 'help') {
      console.error('Unknown command', command, '(try kammacron --help)')
      process.exit(2)
    }
    const top = banner(await installedVersion())
    if (top) console.log(top)
    console.log(HELP)
  }
}
