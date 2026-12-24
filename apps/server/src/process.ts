import { readFile } from 'node:fs/promises'

import { exec } from './worker/git'
import { dual } from './effect/bridge'

/** Is a process with this id there? Another account's counts too. */
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * `ps`, read the same way wherever it is asked: in the C locale (`lstart` is written in the
 * locale's own words, "Jeu 24 déc" in French, and a start time is compared as words), in UTC so
 * that a change of time zone does not move it, and never waited on for long.
 */
export const ps = (args: readonly string[]) =>
  dual(
    exec(['ps', ...args], {
      cwd: '/',
      env: { PATH: process.env['PATH'], LC_ALL: 'C', TZ: 'UTC' },
      timeoutMs: 5000,
    }),
  )

/**
 * When the process with this id began, in words only ever compared with themselves: a pid is handed
 * out again after a crash or a restart of the machine, and then belongs to another program. Linux:
 * the boot and the ticks since it, which setting the clock does not move. Elsewhere: what `ps`
 * says. Null where neither can tell.
 */
export const processStart = async (pid: number): Promise<string | null> => {
  if (process.platform === 'linux') {
    const [boot, stat] = await Promise.all([
      readFile('/proc/sys/kernel/random/boot_id', 'utf8').catch(() => ''),
      readFile(`/proc/${String(pid)}/stat`, 'utf8').catch(() => ''),
    ])
    // the name, in brackets, may hold anything; starttime is the 20th field after it
    const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
    return boot && ticks ? `${boot.trim()} ${ticks}` : null
  }
  const r = await ps(['-o', 'lstart=', '-p', String(pid)]).catch(() => null)
  return r?.code === 0 ? r.stdout.trim() || null : null
}

/**
 * Is the process that wrote down this pid, and when it began, still going? When either time is not
 * known the pid alone decides: refusing to start is safer than two processes on one database.
 */
export const stillRunning = async (pid: number, began: string | null | undefined) => {
  if (!isAlive(pid)) return false
  if (!began) return true
  const now = await processStart(pid)
  return now === null || now === began
}
