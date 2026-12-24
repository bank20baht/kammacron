#!/usr/bin/env -S bun --no-env-file --config=/dev/null
// the flags keep the current folder's .env and bunfig.toml out: they could run code as the owner
import { realpathSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dispatch } from './cli/dispatch'
import { parse, helpFor } from './cli/args'
import { failure } from './cli/errors'
import { connect, proves, urlOf } from './cli/client'
import { print, clean } from './cli/output'

import { newLoginCode } from './auth'
import { banner } from './banner'
import { readSecrets, secretsPath } from './secrets'
import { DEFAULT_PORT, readLock, resolveDataDir, startServer } from './server'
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
import { dual } from './effect/bridge'

const HELP = `kammacron: a scheduler with a board, on this machine

Usage: kammacron <command> [options]

  init [slug]         link this directory to a project
  project             add, list, show, use or archive projects
  card                add, list, move, assign, comment and manage dependencies
  board [--watch]     view the project's Kanban board
  tui                 interactive board and card details
  completion          generate bash, zsh or fish completion
  cron                schedule, explain, run and inspect jobs
  run                 list, show, log, stop or retry executions
  worker              status, limits, pause, resume, enable, disable, run-now
  validate | plan | apply | export   manage schedules in kammacron.yaml
  hook | rule         incoming issues, webhook cards and board triggers
  doctor              check service, tools and project directories

Use kammacron <group> --help for commands. Add --json for scripts.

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

const main = async () => {
  const input = parse(Bun.argv.slice(2))
  const { values, key: command } = input
  const dataDir = resolveDataDir(values['data-dir'])

  const die = (message: string): never => {
    console.error(message)
    process.exit(1)
  }

  /** Opens the web app in the browser, signed in. */
  const openSignedIn = async () => {
    const { url, request } = await dual(connect(dataDir))
    const { code } = await dual(request('post', 'session/code'))
    // through a private file, not the opener's arguments, which other accounts can list
    const file = join(dataDir, 'open.html')
    const target = JSON.stringify(`${url}/login#code=${code}`)
    await writeFile(
      file,
      `<!doctype html><title>kammacron</title><script>location.replace(${target})</script>\n`,
      { mode: 0o600 },
    )
    const opener =
      process.platform === 'darwin'
        ? 'open'
        : process.platform === 'win32'
          ? 'explorer'
          : 'xdg-open'
    await dual(exec([opener, file], { cwd: '/' }))
    console.log(`${url} (not signed in? run \`kammacron token\` and paste the token)`)
    await Bun.sleep(5000) // the browser reads the file in its own time
    await rm(file, { force: true })
  }

  /** One line when npm has a newer release; nothing when it has not, or cannot be asked. */
  const sayIfNewer = async () => {
    const { current, latest, available } = await dual(
      updateStatus({
        dataDir,
        current: await dual(installedVersion()),
      }),
    )
    if (available)
      console.log(`kammacron ${latest ?? ''} is out (this is ${current}). Run: kammacron update`)
  }

  const update = async () => {
    const install = installOf(Bun.main.startsWith('/$bunfs/') ? Bun.main : realpathSync(Bun.main))
    const now = await dual(installedVersion())
    const { current, latest, available } = await dual(
      spin('Looking for a newer kammacron', () =>
        dual(updateStatus({ dataDir, current: now, force: true })),
      ),
    )
    if (latest !== null && !available) {
      console.log(`kammacron ${current} is the latest`)
      return
    }
    if (install !== 'bun-global') die(UPDATE_BY_HAND[install])
    const r = await dual(
      spin(`Installing kammacron ${latest ?? 'the latest'}`, () =>
        dual(exec(['bun', 'add', '-g', 'kammacron@latest'], { cwd: '/' })),
      ),
    )
    if (r.code !== 0) die(r.stderr)
    console.log(`updated: ${current} → ${latest ?? 'the latest'}`)
    if (await dual(spin('Restarting the service', restartService)))
      console.log('The service is restarted on the new version.')
    else if (await dual(readLock(dataDir)))
      console.log(
        'kammacron is still running the old version: stop it and `kammacron start` again.',
      )
  }

  /** How long the sign-in link `start` prints works: long enough to switch to the browser. */
  const START_CODE_MS = 10 * 60_000

  const which = async (name: string) => {
    const r = await dual(exec(['sh', '-c', `command -v ${name}`], { cwd: '/' }))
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
    return dual(
      installService({
        bun,
        entry,
        dataDir,
        port,
        path: process.env['PATH'] ?? '',
        noUpdateCheck: Boolean(process.env['KAMMACRON_NO_UPDATE_CHECK']),
      }),
    )
  }

  const missingTools = async () => {
    const missing = []
    for (const tool of ['git', 'claude', 'codex']) if (!(await which(tool))) missing.push(tool)
    return missing
  }

  const startCommand = async () => {
    const port = values.port ? Number(values.port) : undefined
    const handle = await dual(
      startServer({
        port,
        host: values.host,
        dataDir,
        worker: !values['no-worker'],
      }),
    ).catch((error: unknown) => die(error instanceof Error ? error.message : String(error)))
    const v = await dual(installedVersion())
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
      void dual(handle.stop())
        .catch((error: unknown) => {
          console.error('kammacron: stopping failed:', error)
        })
        .finally(() => process.exit(0))
    }
    process.on('SIGTERM', stop)
    process.on('SIGINT', stop)
    sayIfNewer().catch(() => undefined) // not awaited: npm is never in the way of starting
    return
  }
  const statusCommand = async () => {
    const { lock, request, url } = await dual(connect(dataDir))
    const status = await dual(request('get', 'status'))
    if (values.json || values.quiet) {
      print(values, { ...status, lock, url }, undefined, lock.pid)
      return
    }
    console.log(`running: pid ${String(lock.pid)}, ${url}, since ${lock.started_at}`)
    console.log(`worker: ${!status.worker_enabled ? 'off' : status.paused ? 'PAUSED' : 'on'}`)
    for (const job of status.jobs) console.log(`  job-${String(job.id)}: ${clean(job.name)}`)
    for (const r of status.running)
      console.log(
        `  run ${String(r.run_id)}: ${r.card_id === null ? `schedule ${clean(r.schedule_name ?? '')}` : `#${String(r.card_id)} ${clean(r.card_title ?? '')}`}`,
      )
    for (const p of status.paused_projects)
      console.log(`  project ${clean(p.name)} paused: ${clean(p.reason ?? '')}`)
    console.log(`review: ${String(status.review)} card${status.review === 1 ? '' : 's'}`)
    await sayIfNewer()
    return
  }
  const installCommand = async () => {
    for (const line of await installHere()) console.log(line)
    const missing = await missingTools()
    if (missing.length)
      console.log(
        `warning: not on this PATH: ${missing.join(', ')}. The worker will not find them.`,
      )
    return
  }
  if (command === 'worker status') return statusCommand()
  switch (command) {
    case 'start':
      return startCommand()
    case 'open':
      await openSignedIn()
      break
    case 'status':
      return statusCommand()
    case 'token': {
      const { url, token } = await dual(connect(dataDir))
      console.log(
        `claude mcp add --transport http kammacron ${url}/mcp --header "Authorization: Bearer ${token}"`,
      )
      break
    }
    case 'setup':
      await dual(
        setup({
          installed: serviceInstalled,
          lock: () => dual(readLock(dataDir)),
          install: installHere,
          answers: async (lock) => {
            const secrets = await dual(readSecrets(secretsPath(dataDir)))
            return secrets !== null && (await dual(proves(urlOf(lock), secrets.api_token)))
          },
          missing: missingTools,
          open: process.stdout.isTTY ? openSignedIn : null,
          say: (line) => {
            console.log(line)
          },
          busy: spin,
          logFile: logFile(dataDir),
        }),
      ).catch((error: unknown) => die(error instanceof Error ? error.message : String(error)))
      break
    case 'install-service':
      return installCommand()
    case 'uninstall-service':
      for (const line of await dual(uninstallService())) console.log(line)
      break
    case 'update':
      await update()
      break
    case 'version':
      {
        const v = await dual(installedVersion())
        print(values, { version: v }, v)
      }
      break
    default: {
      if (command !== 'help') return dual(dispatch(input, dataDir))
      const topic = helpFor(input.topic)
      if (topic)
        console.log('Usage\n' + topic + '\n\nGlobal options  --data-dir DIR  --no-color  --help')
      else {
        const top = banner(await dual(installedVersion()))
        if (top) console.log(top)
        console.log(HELP)
      }
    }
  }
}
await main().catch(failure)
