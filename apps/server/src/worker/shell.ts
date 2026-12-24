import { createRedactor } from './redact'

type ShellResult = {
  exitCode: number
  /** The last `TAIL` characters of stdout and stderr, as they came. */
  output: string
  stopped: boolean
  timedOut: boolean
}

export type ShellHandle = {
  result: Promise<ShellResult>
  /** SIGTERM, then SIGKILL after 10 s. */
  stop: () => void
  /** SIGKILL now: the process is going away and cannot wait. */
  kill: () => void
}

const TAIL = 8000
/** After the command exits: output that was already written comes at once; this long with none is its end. */
const QUIET_MS = 250
/** And no longer than this in all, for a process left behind that never stops printing. */
const DRAIN_MS = 3000
const LEFT_RUNNING =
  '\n[kammacron] the command ended; a process it left running still holds its output, and what that prints from here on is not kept\n'

/**
 * `sh -c <command>` in its own process group, so Stop and the timeout reach whatever it started
 * (ssh, a test runner). Output goes to `onChunk` (redacted) and its end is kept for the step row.
 *
 * The command is over when its shell exits, not when its output closes: `server & echo started`
 * leaves `server` holding the pipe, and waiting for that would keep the job "running" until the
 * timeout killed it and called a command that exited 0 a failure. What the process left behind
 * prints later is read and dropped, so it never writes to a closed pipe.
 */
/**
 * The project directory at /work, as `docker run --mount` reads it: a list split at commas, where
 * a field holding a comma or a quote is quoted whole and its quotes doubled. Unquoted, a directory
 * named `a,b` is two fields and the run never starts.
 */
export const dockerMount = (dir: string) => {
  const source = 'source=' + dir
  const field = /[",\n]/.test(source) ? '"' + source.replace(/"/g, '""') + '"' : source
  return 'type=bind,' + field + ',target=/work'
}

export const spawnShell = (options: {
  sshHost?: string | null
  dockerImage?: string | null
  command: string
  cwd: string
  env: Record<string, string>
  timeoutMs: number
  secrets: readonly string[]
  onChunk: (text: string) => void | Promise<void>
}): ShellHandle => {
  const remote = options.sshHost
  const args = remote
    ? ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '--', remote, 'sh -s']
    : options.dockerImage
      ? [
          'docker',
          'run',
          '--rm',
          '--init',
          '--mount',
          dockerMount(options.cwd),
          '-w',
          '/work',
          options.dockerImage,
          'sh',
          '-c',
          options.command,
        ]
      : ['sh', '-c', options.command]
  const proc = Bun.spawn(args, {
    cwd: options.cwd,
    env: options.env,
    stdin: remote ? new TextEncoder().encode(options.command + '\n') : 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    detached: true,
  })
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-proc.pid, name)
    } catch {
      proc.kill(name)
    }
  }
  let stopped = false
  let timedOut = false
  let killTimer: ReturnType<typeof setTimeout> | undefined
  const end = () => {
    signal('SIGTERM')
    killTimer = setTimeout(() => {
      signal('SIGKILL')
    }, 10_000)
  }
  const timeout = setTimeout(() => {
    timedOut = true
    end()
  }, options.timeoutMs)

  let tail = ''
  /** The result is out: nothing more is kept. */
  let over = false
  /** When output last came, or was last being written down. */
  let lastOutput = Date.now()
  let writing = 0
  const keep = async (text: string) => {
    if (!text || over) return
    tail = (tail + text).slice(-TAIL)
    writing++
    try {
      await options.onChunk(text)
    } finally {
      writing--
      lastOutput = Date.now()
    }
  }
  const read = (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    const redactor = createRedactor(options.secrets)
    const done = (async () => {
      for await (const chunk of stream) {
        lastOutput = Date.now()
        await keep(redactor.push(decoder.decode(chunk, { stream: true })))
      }
      await keep(redactor.end())
    })()
    /** What the redactor still holds back (the start of what may be a secret), for an early end. */
    return { done, flush: () => keep(redactor.end()) }
  }
  const result = (async (): Promise<ShellResult> => {
    const streams = [read(proc.stdout), read(proc.stderr)]
    // set from the pipes' own end, so held in an object: a `let` reads as never changing here
    const pipes = { closed: false }
    const all = Promise.all(streams.map((s) => s.done)).then(() => {
      pipes.closed = true
    })
    const exitCode = await Promise.race([all.then(() => proc.exited), proc.exited])
    // the shell is gone: its own output is in the pipe already; a quiet moment is the end of it
    const until = Date.now() + DRAIN_MS
    const busy = () => writing > 0 || Date.now() - lastOutput < QUIET_MS
    while (!pipes.closed && Date.now() < until && busy())
      await Promise.race([all, Bun.sleep(QUIET_MS / 5)])
    if (!pipes.closed) {
      for (const stream of streams) await stream.flush()
      await keep(LEFT_RUNNING)
      // keep reading, and drop it: the process left behind must not die of a closed pipe
      all.catch(() => undefined)
    }
    over = true
    clearTimeout(timeout)
    if (killTimer) clearTimeout(killTimer)
    return { exitCode, output: tail, stopped, timedOut }
  })()
  return {
    result,
    stop: () => {
      if (stopped) return
      stopped = true
      end()
    },
    kill: () => {
      stopped = true
      signal('SIGKILL')
    },
  }
}
