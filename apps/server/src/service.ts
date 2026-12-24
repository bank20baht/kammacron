import { runService, tryFile, fromTask } from './effect/run'
import { Effect } from 'effect'
import { access, chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { exec } from './worker/git'

const LABEL = 'dev.kammacron.server'
/** `bun <entry>` skips the shebang, so its flags are given here too. */
const BUN_FLAGS = ['--no-env-file', '--config=/dev/null']
const UNIT = 'kammacron.service'

export type ServiceSpec = {
  /** Full path of `bun` (never a bunx cache path: a cache can be cleared). */
  bun: string
  /** The installed CLI entry (global package), run as `bun <entry> start`; null for the compiled binary. */
  entry: string | null
  dataDir: string
  port: number
  /** The shell's PATH now: what `claude`, `git` and hooks need, which launchd/systemd lack. */
  path: string
  /** Carried into the service, which does not see the shell's environment. */
  noUpdateCheck?: boolean
  /**
   * The variables a person added to the service file by hand (`DATABASE_URL`, a chat channel's):
   * the file is written whole each time, so they are read from the old one and written again.
   */
  env?: Record<string, string>
  /** systemd `EnvironmentFile=` lines the person added, kept the same way. */
  envFiles?: string[]
}

export const logFile = (dataDir: string) => join(dataDir, 'logs', 'server.log')

const xml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const unxml = (text: string) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/** What kammacron sets itself each time, from the shell it is installed from. */
const OWN_ENV = new Set(['PATH', 'HOME'])
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** kammacron's own variables, then the person's: theirs never replace `PATH` or `HOME`. */
const serviceEnv = (spec: ServiceSpec, own: Record<string, string>) =>
  Object.entries({
    ...own,
    ...Object.fromEntries(Object.entries(spec.env ?? {}).filter(([name]) => !(name in own))),
    ...(spec.noUpdateCheck ? { KAMMACRON_NO_UPDATE_CHECK: '1' } : {}),
  })

export const launchdPlist = (spec: ServiceSpec) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(spec.bun)}</string>${spec.entry === null ? '' : [...BUN_FLAGS, spec.entry].map((a) => `\n    <string>${xml(a)}</string>`).join('')}
    <string>start</string>
    <string>--port</string><string>${String(spec.port)}</string>
    <string>--data-dir</string><string>${xml(spec.dataDir)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>${serviceEnv(spec, { PATH: spec.path, HOME: homedir() })
    .map(([name, value]) => `\n    <key>${xml(name)}</key><string>${xml(value)}</string>`)
    .join('')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(logFile(spec.dataDir))}</string>
  <key>StandardErrorPath</key><string>${xml(logFile(spec.dataDir))}</string>
</dict>
</plist>
`

const systemdQuote = (text: string) => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

export const systemdUnit = (spec: ServiceSpec) => `[Unit]
Description=kammacron (Kanban + MCP + Claude worker)
After=network-online.target

[Service]
Type=simple
ExecStart=${systemdQuote(spec.bun)}${spec.entry === null ? '' : ` ${BUN_FLAGS.join(' ')} ${systemdQuote(spec.entry)}`} start --port ${String(spec.port)} --data-dir ${systemdQuote(spec.dataDir)}
${[
  ...serviceEnv(spec, { PATH: spec.path }).map(
    ([name, value]) => `Environment=${systemdQuote(`${name}=${value}`)}`,
  ),
  ...(spec.envFiles ?? []).map((file) => `EnvironmentFile=${file}`),
].join('\n')}
Restart=always
RestartSec=10
StandardOutput=append:${logFile(spec.dataDir)}
StandardError=append:${logFile(spec.dataDir)}

[Install]
WantedBy=default.target
`

/** The variables in a launchd plist's `EnvironmentVariables` that are not kammacron's own. */
export const plistEnv = (plist: string): Record<string, string> => {
  const dict = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(plist)?.[1] ?? ''
  const found: Record<string, string> = {}
  for (const [, key, value] of dict.matchAll(
    /<key>([^<]*)<\/key>\s*(?:<string>([^<]*)<\/string>|<string\/>)/g,
  )) {
    const name = unxml(key ?? '')
    if (ENV_NAME.test(name) && !OWN_ENV.has(name)) found[name] = unxml(value ?? '')
  }
  return found
}

/**
 * The same of a systemd unit: its `Environment=` assignments (one or several to a line, quoted or
 * not) and its `EnvironmentFile=` lines.
 */
export const unitEnv = (unit: string): { env: Record<string, string>; envFiles: string[] } => {
  const env: Record<string, string> = {}
  const envFiles: string[] = []
  for (const line of unit.split('\n')) {
    const file = /^\s*EnvironmentFile=(.+)$/.exec(line)?.[1]
    if (file !== undefined) envFiles.push(file.trim())
    const assigned = /^\s*Environment=(.*)$/.exec(line)?.[1]
    if (assigned === undefined) continue
    for (const [, quoted, single, bare] of assigned.matchAll(
      /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g,
    )) {
      const text = quoted === undefined ? (single ?? bare ?? '') : quoted.replace(/\\(.)/g, '$1')
      const at = text.indexOf('=')
      const name = text.slice(0, Math.max(at, 0))
      if (ENV_NAME.test(name) && !OWN_ENV.has(name)) env[name] = text.slice(at + 1)
    }
  }
  return { env, envFiles }
}

/** The spec with what the person added to the installed file, read before it is written over. */
const withKept = Effect.fn('service.withKept')(function* (
  spec: ServiceSpec,
  path: string,
  read: (text: string) => Pick<ServiceSpec, 'env' | 'envFiles'>,
) {
  const kept = read(yield* tryFile('readFile', path, () => readFile(path, 'utf8').catch(() => '')))
  return {
    ...spec,
    env: { ...kept.env, ...spec.env },
    envFiles: [...new Set([...(kept.envFiles ?? []), ...(spec.envFiles ?? [])])],
  }
})

/** Readable by this account only: a variable the person added may be a database password. */
const writePrivate = Effect.fn('service.writePrivate')(function* (path: string, text: string) {
  yield* tryFile('writeFile', path, () => writeFile(path, text, { mode: 0o600 }))
  // the mode above is for a new file; one from an earlier install keeps its own
  yield* tryFile('chmod', path, () => chmod(path, 0o600))
})

/** Names only: a value may be a database password. */
const keptLine = (spec: ServiceSpec) => {
  const names = [...Object.keys(spec.env ?? {}), ...(spec.envFiles ?? [])]
  return names.length > 0 ? [`Kept from the service file: ${names.join(', ')}`] : []
}

const plistPath = () => join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`)
const unitPath = () => join(homedir(), '.config', 'systemd', 'user', UNIT)

type Run = (args: string[], options: { cwd: string }) => Promise<{ code: number; stderr: string }>

/** launchd gives a job 20 s to stop before it kills it. */
const UNLOAD_MS = 30_000

/**
 * Takes the running job out of launchd and waits until it is gone: `bootout` returns while the old
 * process is still stopping, and a `bootstrap` then fails with "5: Input/output error".
 */
export const unload = Effect.fn('service.unload')(function* (
  domain: string,
  run: Run = (args, options) => runService(exec(args, options)),
  waitMs: number = UNLOAD_MS,
) {
  const target = `${domain}/${LABEL}`
  yield* fromTask('service.unload', () => run(['launchctl', 'bootout', target], { cwd: '/' }))
  const until = Date.now() + waitMs
  // `print` answers 0 for as long as the job is there
  while (Date.now() < until) {
    if (
      (yield* fromTask('service.unload', () => run(['launchctl', 'print', target], { cwd: '/' })))
        .code !== 0
    )
      return
    yield* Effect.sleep(100)
  }
})

/** Writes the service file and starts it. Returns lines to show the person. */
export const installService = Effect.fn('service.installService')(function* (spec: ServiceSpec) {
  yield* tryFile('mkdir', join(spec.dataDir, 'logs'), () =>
    mkdir(join(spec.dataDir, 'logs'), { recursive: true, mode: 0o700 }),
  )
  if (process.platform === 'darwin') {
    const path = plistPath()
    yield* tryFile('mkdir', join(homedir(), 'Library', 'LaunchAgents'), () =>
      mkdir(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true }),
    )
    const domain = `gui/${String(process.getuid?.() ?? 0)}`
    const full = yield* withKept(spec, path, (text) => ({ env: plistEnv(text) }))
    yield* unload(domain)
    yield* writePrivate(path, launchdPlist(full))
    const r = yield* exec(['launchctl', 'bootstrap', domain, path], { cwd: '/' })
    if (r.code !== 0) throw new Error(`launchctl bootstrap: ${r.stderr.trim()}`)
    return [
      `Installed ${path}`,
      ...keptLine(full),
      `Logs: ${logFile(spec.dataDir)}`,
      `Stop: kammacron uninstall-service`,
    ]
  }
  if (process.platform === 'linux') {
    const path = unitPath()
    yield* tryFile('mkdir', join(homedir(), '.config', 'systemd', 'user'), () =>
      mkdir(join(homedir(), '.config', 'systemd', 'user'), { recursive: true }),
    )
    const full = yield* withKept(spec, path, unitEnv)
    yield* writePrivate(path, systemdUnit(full))
    for (const args of [['daemon-reload'], ['enable', '--now', UNIT], ['restart', UNIT]]) {
      const r = yield* exec(['systemctl', '--user', ...args], { cwd: '/' })
      if (r.code !== 0) throw new Error(`systemctl --user ${args.join(' ')}: ${r.stderr.trim()}`)
    }
    return [
      `Installed ${path}`,
      ...keptLine(full),
      `Logs: ${logFile(spec.dataDir)}`,
      'To keep it running after you log out: loginctl enable-linger',
    ]
  }
  throw new Error(
    'install-service supports macOS (launchd) and Linux (systemd --user). On Windows run `kammacron start`.',
  )
})

/** Is the service's file there? */
export const serviceInstalled = Effect.fn('service.serviceInstalled')(function* () {
  const file =
    process.platform === 'darwin' ? plistPath() : process.platform === 'linux' ? unitPath() : null
  return (
    file !== null &&
    (yield* tryFile('access', file, () =>
      access(file).then(
        () => true,
        () => false,
      ),
    ))
  )
})

/** Restarts the installed service, as it was installed. False when there is none. */
export const restartService = Effect.fn('service.restartService')(function* () {
  if (!(yield* serviceInstalled())) return false
  const args =
    process.platform === 'darwin'
      ? ['launchctl', 'kickstart', '-k', `gui/${String(process.getuid?.() ?? 0)}/${LABEL}`]
      : ['systemctl', '--user', 'restart', UNIT]
  const r = yield* exec(args, { cwd: '/' })
  if (r.code !== 0) throw new Error(`${args.join(' ')}: ${r.stderr.trim()}`)
  return true
})

export const uninstallService = Effect.fn('service.uninstallService')(function* () {
  if (process.platform === 'darwin') {
    yield* exec(['launchctl', 'bootout', `gui/${String(process.getuid?.() ?? 0)}/${LABEL}`], {
      cwd: '/',
    })
    yield* tryFile('rm', plistPath(), () => rm(plistPath(), { force: true }))
    return [`Removed ${plistPath()}`]
  }
  if (process.platform === 'linux') {
    yield* exec(['systemctl', '--user', 'disable', '--now', UNIT], { cwd: '/' })
    yield* tryFile('rm', unitPath(), () => rm(unitPath(), { force: true }))
    yield* exec(['systemctl', '--user', 'daemon-reload'], { cwd: '/' })
    return [`Removed ${unitPath()}`]
  }
  throw new Error('no service on this platform')
})
