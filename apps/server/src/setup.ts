import type { ServerLock } from './server'

/** What `setup` needs of the machine; the CLI gives the real ones, a test its own. */
export type SetupDeps = {
  /** Is the service's file already there? */
  installed: () => Promise<boolean>
  /** The kammacron holding the data dir now, if one is. */
  lock: () => Promise<ServerLock | null>
  /** Writes the service file and starts it (installService); the lines to show. */
  install: () => Promise<string[]>
  /** Does what listens where the lock says prove it is this kammacron? */
  answers: (lock: ServerLock) => Promise<boolean>
  /** Which of the tools runs need are not on this PATH. */
  missing: () => Promise<string[]>
  /** Opens the web app signed in; null with nobody at a terminal. */
  open: (() => Promise<void>) | null
  say: (line: string) => void
  /** Shows that something slow is going (a spinner at a terminal); left out, nothing is shown. */
  busy?: <T>(text: string, work: () => Promise<T>) => Promise<T>
  logFile: string
  /** How long the service has to answer: the first start creates the database. */
  waitMs?: number
}

const WAIT_MS = 90_000
const EVERY_MS = 250

/**
 * `kammacron setup`: the service installed, answering, and the web app open. Safe to run again: it
 * reinstalls the service, so a new port or PATH takes.
 */
export const setup = async (deps: SetupDeps): Promise<void> => {
  const before = await deps.lock()
  // one started by hand holds the data dir: the service could never start beside it
  if (before && !(await deps.installed()))
    throw new Error(
      `kammacron is already running (pid ${String(before.pid)}, port ${String(before.port)}). Stop it, then run kammacron setup again.`,
    )
  const busy = deps.busy ?? ((_text, work) => work())
  for (const line of await busy('Installing the service', deps.install)) deps.say(line)

  const waitMs = deps.waitMs ?? WAIT_MS
  const until = Date.now() + waitMs
  const port = await busy('Waiting for kammacron to answer', async () => {
    for (;;) {
      const lock = await deps.lock()
      // a new process: the one from before may still be on its way out
      if (lock && lock.pid !== before?.pid && (await deps.answers(lock))) return lock.port
      if (Date.now() >= until)
        throw new Error(
          `the service did not answer within ${String(Math.round(waitMs / 1000))} s. See ${deps.logFile}. If something else holds the port: kammacron setup --port <n>`,
        )
      await Bun.sleep(EVERY_MS)
    }
  })
  deps.say(`kammacron is running on port ${String(port)}, and starts again at login.`)

  const missing = await deps.missing()
  if (missing.length)
    deps.say(`warning: not on this PATH: ${missing.join(', ')}. The worker will not find them.`)
  if (deps.open) await deps.open()
  else deps.say('Open it: kammacron open')
}
