import { tryChild, runService, fromTask } from '../effect/run'
import { Effect } from 'effect'
import { join } from 'node:path'

export type Exec = { code: number; stdout: string; stderr: string }

/** A stream as text: all of it, or only its last `tail` characters. */
const readText = async (stream: ReadableStream<Uint8Array>, tail?: number) => {
  if (tail === undefined) return new Response(stream).text()
  const decoder = new TextDecoder()
  let text = ''
  for await (const chunk of stream)
    text = (text + decoder.decode(chunk, { stream: true })).slice(-tail)
  return (text + decoder.decode()).slice(-tail)
}

/**
 * Runs a command; never throws for a non-zero exit (the caller reads `code`). It runs in a process
 * group of its own, so the timeout ends what it started too: a `sh -c` whose child still held the
 * output pipe would otherwise keep this waiting long after the shell was killed.
 */
export const exec = Effect.fn('git.exec')(
  (
    cmd: readonly string[],
    options: {
      cwd: string
      /** The whole environment, not additions to ours; ours when omitted. */
      env?: Record<string, string | undefined>
      timeoutMs?: number
      input?: string
      /** Keep only the last this many characters of stdout and of stderr (a command's long log). */
      tail?: number
    },
  ) =>
    tryChild(cmd[0] ?? 'command', async (): Promise<Exec> => {
      const proc = Bun.spawn([...cmd], {
        cwd: options.cwd,
        env: options.env ?? process.env,
        stdin: options.input === undefined ? 'ignore' : new TextEncoder().encode(options.input),
        stdout: 'pipe',
        stderr: 'pipe',
        detached: true,
      })
      const timer =
        options.timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              try {
                process.kill(-proc.pid, 'SIGKILL')
              } catch {
                proc.kill('SIGKILL')
              }
            }, options.timeoutMs)
      try {
        const [stdout, stderr, code] = await Promise.all([
          readText(proc.stdout, options.tail),
          readText(proc.stderr, options.tail),
          proc.exited,
        ])
        return { code, stdout, stderr }
      } finally {
        if (timer) clearTimeout(timer)
      }
    }),
)

export type Git = ReturnType<typeof gitIn>

/** git in one directory, with the worker's PATH (hooks need it too). */
export const gitIn = (cwd: string, env: Record<string, string | undefined> = process.env) => {
  const run = (...args: string[]) =>
    exec(['git', ...args], { cwd, env: { GIT_TERMINAL_PROMPT: '0', ...env } })
  const out = async (...args: string[]) => {
    const r = await runService(run(...args))
    if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.stdout).trim()}`)
    return r.stdout.trim()
  }
  return { cwd, run, out }
}

type DirCheck = {
  ok: boolean
  checks: { name: string; ok: boolean; detail: string }[]
}

/** What Settings shows for a project's directory: is it there, and what kammacron finds in it. */
export const checkDir = Effect.fn('git.checkDir')(function* (
  path: string,
  env: Record<string, string | undefined> = process.env,
) {
  const checks: DirCheck['checks'] = []
  const isDir = (yield* exec(['test', '-d', path], { cwd: '/' })).code === 0
  checks.push({
    name: 'directory',
    ok: isDir,
    detail: isDir ? path : 'no directory at this path',
  })
  if (!isDir) return { ok: false, checks }
  const local = yield* localGit(gitIn(path, env))
  checks.push({
    name: 'git',
    ok: true,
    detail: !local.repo
      ? 'not a git repository (fine: the playbook decides)'
      : local.branch
        ? `on ${local.branch}${local.dirty ? ', with uncommitted changes' : ''}`
        : 'a detached HEAD (fine: the playbook decides)',
  })
  const rules = ['CLAUDE.md', '.claude/CLAUDE.md', '.claude-worker/prompt.md']
  const found: string[] = []
  for (const name of rules)
    if (yield* fromTask('git.checkDir', () => Bun.file(join(path, name)).exists())) found.push(name)
  checks.push({
    name: 'project instructions',
    ok: true,
    detail: found.length > 0 ? found.join(', ') : 'none (CLAUDE.md or .claude-worker/prompt.md)',
  })
  return { ok: true, checks }
})

/** The project's directory as git sees it now, from local refs only (no fetch): for the board. */
type LocalGit = {
  /** Whether the directory is in a git repository at all; a playbook may not need one. */
  repo: boolean
  /** The checked-out branch; null on a detached HEAD or outside a repo. */
  branch: string | null
  /** Uncommitted changes, untracked files included (ignored ones not). */
  dirty: boolean
  /** Commits on the branch that origin's copy lacks, and the other way; null without one. */
  ahead: number | null
  behind: number | null
}

export const localGit = Effect.fn('git.localGit')(function* (repo: Git) {
  const head = yield* repo.run('branch', '--show-current')
  if (head.code !== 0) return { repo: false, branch: null, dirty: false, ahead: null, behind: null }
  const branch = head.stdout.trim() || null
  const status = yield* repo.run('status', '--porcelain')
  const dirty = status.code === 0 && status.stdout.trim() !== ''
  if (!branch) return { repo: true, branch, dirty, ahead: null, behind: null }
  const counts = yield* repo.run('rev-list', '--left-right', '--count', `HEAD...origin/${branch}`)
  const [ahead, behind] = counts.stdout.trim().split(/\s+/).map(Number)
  const result: LocalGit =
    counts.code === 0 && ahead !== undefined && behind !== undefined
      ? { repo: true, branch, dirty, ahead, behind }
      : { repo: true, branch, dirty, ahead: null, behind: null }
  return result
})
