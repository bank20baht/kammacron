import type { Stats } from 'node:fs'
import { open, readdir, readlink, stat, type FileHandle } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { Deferred, Effect } from 'effect'

import { tryFile } from '../effect/run'
import { ps } from '../process'
import { exec } from '../worker/git'
import {
  TAIL_BYTES,
  firstLine,
  linesBetween,
  readJson,
  recentSessions,
  record,
} from './agent-files'
import { conflict, notFound } from './errors'

/**
 * The Claude Code and Codex sessions open on this machine, whoever started them: a terminal, an
 * IDE, the desktop app, or kammacron. Read from what each tool keeps on disk and from the process
 * table; nothing here talks to either tool. Their files are not a published format, so every read
 * is forgiving: what cannot be read is left out, never an error.
 *
 * Claude Code writes `~/.claude/sessions/<pid>.json` for each process (`status`: busy, shell or
 * idle) and the conversation to `~/.claude/projects/<folder>/<session id>.jsonl`, with the tokens
 * of each answer. Codex writes `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, with `task_started`
 * and `task_complete` around a turn and the tokens of each.
 */

type Agent = 'claude' | 'codex'
/** working: a turn is going (tokens are spent); shell: it waits on a command it ran. */
type SessionStatus = 'working' | 'shell' | 'idle'
/** How the session pays: the account's plan, or an API key (by the token). */
type Billing = 'subscription' | 'api' | 'cloud' | 'unknown'

type Tokens = { input: number; output: number; cache_read: number; cache_write: number }

export type LocalSession = {
  agent: Agent
  /** The tool's own id of the conversation: `claude --resume <id>`, `codex resume <id>`. */
  id: string
  /** The process, when there is one of its own (a desktop app's thread has none). */
  pid: number | null
  name: string
  cwd: string
  status: SessionStatus
  /** Since when it is in that status (Claude says; for Codex, the turn's start). */
  status_since: string | null
  started_at: string | null
  /** The newest line of its conversation. */
  last_activity_at: string | null
  model: string | null
  billing: Billing
  /** Tokens of the answers in the last 5 minutes, and in the last hour. */
  tokens_5m: Tokens
  tokens_1h: Tokens
  /** Working (or in a command) and nothing written for 15 minutes: worth a look. */
  quiet: boolean
  /** Started by kammacron: the run it belongs to, stopped through the run. */
  run_id: number | null
  /** Stop can end it: it has a process of its own that is still the one the tool named. */
  stoppable: boolean
}

const QUIET_MS = 15 * 60_000
const FIVE_MIN = 5 * 60_000
const HOUR = 60 * 60_000
/** How long a Codex turn may sit open with no line written before it no longer counts as going. */
const CODEX_STALE_MS = 2 * HOUR

const claudeHome = () => process.env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude')
const codexHome = () => process.env['CODEX_HOME'] ?? join(homedir(), '.codex')

const str = (v: unknown) => (typeof v === 'string' ? v : null)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const none = (): Tokens => ({ input: 0, output: 0, cache_read: 0, cache_write: 0 })
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toJSON())

/** A line of a session file as an object; null for one that does not read (cut short, not JSON). */
const lineOf = (text: string | null): Record<string, unknown> | null => {
  if (!text) return null
  try {
    return record(JSON.parse(text))
  } catch {
    return null
  }
}

/**
 * One reading of the machine: its instant, the kammacron run a process belongs to (when it is one
 * of kammacron's), and the files it looked at, so what is kept of the others can be let go.
 */
type Scan = { now: number; runOf: (pid: number) => number | null; read: Set<string> }

// ---------------------------------------------------------------- processes

type Proc = { pid: number; ppid: number; started: string; env: string }

const PROC_FIELDS = ['eww', '-o', 'pid=,ppid=,lstart=,command=', '-p']

/**
 * What `ps` says of these pids. One it will not take (a number too large for this system) makes
 * it say nothing of the others either: then each is asked alone, and only that one is lost.
 */
const psRows = Effect.fn('local-sessions.psRows')(function* (pids: readonly number[]) {
  const r = yield* ps([...PROC_FIELDS, pids.join(',')])
  if (r.stderr.trim() === '' || pids.length < 2) return r.stdout
  // a pid asked alone is answered as it is, refused or not
  const alone = yield* Effect.all(
    pids.map((pid) => ps([...PROC_FIELDS, String(pid)])),
    { concurrency: 'unbounded' },
  )
  return alone.map((one) => one.stdout).join('\n')
})

/**
 * The processes asked for, in one `ps`: when each started (to tell a pid the OS gave to another
 * program since) and the names of the variables its environment holds. `ps eww` shows a process's
 * environment only to its own user, which kammacron is. Values are never kept, only which names
 * are there.
 */
const processes = Effect.fn('local-sessions.processes')(function* (pids: readonly number[]) {
  const out = new Map<number, Proc>()
  if (pids.length === 0) return out
  for (const line of (yield* psRows([...new Set(pids)])).split('\n')) {
    // pid, ppid, then `lstart` (five words: Thu Nov 19 01:59:25 2026), then the command and its env
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/.exec(line)
    if (!m) continue
    const names = [...(m[4] ?? '').matchAll(/(?:^|\s)([A-Z_][A-Z0-9_]*)=/g)]
      .map((x) => x[1])
      .join(' ')
    out.set(Number(m[1]), {
      pid: Number(m[1]),
      ppid: Number(m[2]),
      started: (m[3] ?? '').replace(/\s+/g, ' '),
      env: ` ${names} `,
    })
  }
  return out
})

/** How a process pays, from its environment: an API key or a cloud provider, else the plan. */
const billingOf = (
  proc: Proc | undefined,
  apiVars: readonly string[],
  cloudVars: readonly string[],
) => {
  if (!proc) return 'unknown' as const
  if (cloudVars.some((v) => proc.env.includes(` ${v} `))) return 'cloud' as const
  if (apiVars.some((v) => proc.env.includes(` ${v} `))) return 'api' as const
  return 'subscription' as const
}

/**
 * Whether the process the tool named is still that one: same pid, same start time. A file that
 * names no start time (an older Claude Code's) is taken at its word here, and its session is
 * listed as one Stop cannot end: the pid may be another program's by now.
 */
const sameProcess = (proc: Proc | undefined, started: string | null) =>
  proc !== undefined && (started === null || proc.started === started.replace(/\s+/g, ' '))

// ---------------------------------------------------------------- conversation tails

/** One answer's tokens; `id` is Claude's message id (a message written in parts repeats it). */
type Turn = { at: number; id: string | null; tokens: Tokens }
type Tail = { last: number | null; model: string | null; turns: Turn[]; open: number | null }

/**
 * How one tool's lines are read: `line` takes one into what the file said so far, and says
 * whether it opened or closed a turn; `turns`: the tool marks its turns (Codex does).
 */
type Reader = { line: (out: Tail, line: Record<string, unknown>) => boolean; turns: boolean }

/** A conversation file as far as it was read: `next` is where the read after this one goes on. */
type Reading = { key: string; ino: number; next: number; aligned: boolean; tail: Tail }

/**
 * Each file's reading, kept while the file is on the list: a page asks every few seconds, and
 * only what was added since is read. That is also what keeps a long turn open: its `task_started`
 * is megabytes before the file's end by the time it is done.
 */
const tails = new Map<string, Reading>()

const emptyTail = (): Tail => ({ last: null, model: null, turns: [], open: null })

const atOf = (line: Record<string, unknown>) => {
  const t = str(line['timestamp'])
  const ms = t ? Date.parse(t) : NaN
  return Number.isNaN(ms) ? null : ms
}

/** Claude's answers: one usage per message (a message written in parts repeats it). */
const claudeLine = (out: Tail, line: Record<string, unknown>) => {
  const at = atOf(line)
  if (at !== null) out.last = Math.max(out.last ?? 0, at)
  const message = record(line['message'])
  const usage = record(message['usage'])
  if (line['type'] !== 'assistant' || at === null || Object.keys(usage).length === 0) return false
  out.model = str(message['model']) ?? out.model
  const id = str(message['id']) ?? String(at)
  if (out.turns.some((turn) => turn.id === id)) return false
  out.turns.push({
    at,
    id,
    tokens: {
      input: num(usage['input_tokens']),
      output: num(usage['output_tokens']),
      cache_read: num(usage['cache_read_input_tokens']),
      cache_write: num(usage['cache_creation_input_tokens']),
    },
  })
  return false
}

/** A `token_count` event's tokens of the last answer; null when it carries none. */
const codexTokens = (payload: Record<string, unknown>): Tokens | null => {
  const last = record(record(payload['info'])['last_token_usage'])
  if (Object.keys(last).length === 0) return null
  const cached = num(last['cached_input_tokens'])
  return {
    input: Math.max(0, num(last['input_tokens']) - cached),
    output: num(last['output_tokens']) + num(last['reasoning_output_tokens']),
    cache_read: cached,
    cache_write: 0,
  }
}

/**
 * The turn a Codex line opens (its time, in ms) or closes (null): `task_started` opens one,
 * `task_complete` or an abort closes it. Undefined for any other line.
 */
const turnOf = (line: Record<string, unknown>): number | null | undefined => {
  const at = atOf(line)
  if (line['type'] !== 'event_msg' || at === null) return undefined
  const kind = str(record(line['payload'])['type'])
  if (kind === 'task_started') return at
  return kind === 'task_complete' || kind === 'turn_aborted' ? null : undefined
}

/** Codex's lines: its model, its turns, and the tokens of each answer. */
const codexLine = (out: Tail, line: Record<string, unknown>) => {
  const at = atOf(line)
  if (at !== null) out.last = Math.max(out.last ?? 0, at)
  const payload = record(line['payload'])
  if (line['type'] === 'turn_context') out.model = str(payload['model']) ?? out.model
  const turn = turnOf(line)
  if (turn !== undefined) out.open = turn
  const counted = line['type'] === 'event_msg' && payload['type'] === 'token_count'
  const tokens = counted ? codexTokens(payload) : null
  if (tokens && at !== null) out.turns.push({ at, id: null, tokens })
  return turn !== undefined
}

const CLAUDE: Reader = { line: claudeLine, turns: false }
const CODEX: Reader = { line: codexLine, turns: true }

/** How far back a turn's beginning is looked for; one that began before that reads as not open. */
const BACK_BYTES = 64 * 1024 * 1024

const TURN_WORDS = /"(?:task_started|task_complete|turn_aborted)"/

/**
 * Whether a Codex turn was open at `end`, by the last line before it that opens or closes one:
 * when it began (ms), or null when the last turn had ended. Read a tail's length at a time going
 * back, since a turn that has written megabytes began that far before the file's end.
 */
const turnBefore = Effect.fnUntraced(function* (file: FileHandle, end: number) {
  let stop = end
  while (stop > 0 && end - stop < BACK_BYTES) {
    const start = Math.max(0, stop - TAIL_BYTES)
    const part = yield* linesBetween(file, start, stop, start === 0)
    for (const text of part.lines.reverse()) {
      // most lines are a tool's output, megabytes of it: only one that names a turn is parsed
      const turn = TURN_WORDS.test(text) ? turnOf(lineOf(text) ?? {}) : undefined
      if (turn !== undefined) return turn
    }
    // on from where this part's first whole line began; a part with none is the middle of a line
    stop = part.head !== null && part.head < stop ? part.head : start
  }
  return null
})

/**
 * A file read on from where `kept` left it, or its tail read anew: when it is new here, is
 * another file by now, was cut short, or grew by more than a tail since.
 */
const readOn = Effect.fnUntraced(function* (
  path: string,
  info: Stats,
  key: string,
  kept: Reading | undefined,
  reader: Reader,
) {
  const follows =
    kept?.ino === info.ino && info.size >= kept.next && info.size - kept.next <= TAIL_BYTES
  const on = follows ? kept : null
  const start = on ? on.next : Math.max(0, info.size - TAIL_BYTES)
  // a copy: a read that fails halfway leaves what was kept as it was, to be read on again
  const tail = on ? { ...on.tail, turns: [...on.tail.turns] } : emptyTail()
  // closed whatever came of the read; a close that fails makes the read a failed one
  return yield* Effect.acquireUseRelease(
    tryFile('open', path, () => open(path, 'r')),
    (file) =>
      Effect.gen(function* () {
        const part = yield* linesBetween(file, start, info.size, on ? on.aligned : start === 0)
        let turn = false
        for (const text of part.lines) {
          const line = lineOf(text)
          if (line && reader.line(tail, line)) turn = true
        }
        // a turn longer than the tail began before it: where is looked for once, then carried
        if (!on && reader.turns && !turn && start > 0)
          tail.open = yield* turnBefore(file, part.head ?? start)
        const reading: Reading = {
          key,
          ino: info.ino,
          next: part.next,
          aligned: part.aligned,
          tail,
        }
        return reading
      }),
    (file) => tryFile('close', path, () => file.close()),
  )
})

const readTail = Effect.fnUntraced(function* (path: string, reader: Reader, scan: Scan) {
  scan.read.add(path)
  const info = yield* tryFile('stat', path, () => stat(path)).pipe(Effect.orElseSucceed(() => null))
  if (!info) return null
  const key = `${String(info.size)}:${String(info.mtimeMs)}`
  const kept = tails.get(path)
  // one that went between the two reads is read again the next time; whatever went wrong in
  // reading it (not only what the disk refused), what was kept of it stays
  const reading =
    kept?.key === key
      ? kept
      : yield* readOn(path, info, key, kept, reader).pipe(
          Effect.catchCause(() => Effect.succeed(null)),
        )
  if (reading && reading !== kept) {
    // the tokens of the last hour are all that is asked of them
    reading.tail.turns = reading.tail.turns.filter((turn) => turn.at >= scan.now - HOUR)
    tails.set(path, reading)
  }
  const tail = (reading ?? kept)?.tail ?? emptyTail()
  // no line of it says when: the file's own time does
  return tail.last === null ? { ...tail, last: info.mtimeMs } : tail
})

const sumSince = (turns: readonly Turn[], since: number): Tokens =>
  turns
    .filter((t) => t.at >= since)
    .reduce(
      (a, t) => ({
        input: a.input + t.tokens.input,
        output: a.output + t.tokens.output,
        cache_read: a.cache_read + t.tokens.cache_read,
        cache_write: a.cache_write + t.tokens.cache_write,
      }),
      none(),
    )

// ---------------------------------------------------------------- Claude

type ClaudeEntry = {
  pid: number
  sessionId: string
  name: string
  cwd: string
  status: string
  statusUpdatedAt: number | null
  startedAt: number | null
  procStart: string | null
}

/** A folder's entries; none when it is not there or cannot be listed. */
const namesIn = Effect.fnUntraced(function* (dir: string) {
  return yield* tryFile('list', dir, () => readdir(dir)).pipe(
    Effect.orElseSucceed(() => [] as string[]),
  )
})

const claudeEntries = Effect.fn('local-sessions.claudeEntries')(function* (home: string) {
  const dir = join(home, 'sessions')
  const names = (yield* namesIn(dir)).filter((n) => n.endsWith('.json'))
  const out: ClaudeEntry[] = []
  for (const name of names) {
    // Claude Code writes its file again at each change of status: one caught half written does
    // not read, and is left out this once while the others stay
    const d = record(yield* readJson(join(dir, name)))
    const pid = d['pid']
    const sessionId = str(d['sessionId'])
    // the pids go to `ps` in one list, which takes whole numbers above 0 and nothing else
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0 || !sessionId) continue
    out.push({
      pid,
      sessionId,
      name: str(d['name']) ?? sessionId.slice(0, 8),
      cwd: str(d['cwd']) ?? '',
      status: str(d['status']) ?? 'idle',
      statusUpdatedAt: typeof d['statusUpdatedAt'] === 'number' ? d['statusUpdatedAt'] : null,
      startedAt: typeof d['startedAt'] === 'number' ? d['startedAt'] : null,
      procStart: str(d['procStart']),
    })
  }
  return out
})

/** `projects/<folder>/<session id>.jsonl`, found by the id (the folder's name is the cwd, encoded). */
const transcripts = Effect.fn('local-sessions.transcripts')(function* (home: string) {
  const root = join(home, 'projects')
  const out = new Map<string, string>()
  for (const folder of yield* namesIn(root))
    for (const name of yield* namesIn(join(root, folder)))
      if (name.endsWith('.jsonl'))
        out.set(name.slice(0, -'.jsonl'.length), join(root, folder, name))
  return out
})

const CLAUDE_STATUS: Record<string, SessionStatus> = { busy: 'working', shell: 'shell' }

const claudeSessions = Effect.fn('local-sessions.claudeSessions')(function* (scan: Scan) {
  const home = claudeHome()
  const entries = yield* claudeEntries(home)
  const procs = yield* processes(entries.map((e) => e.pid))
  const files = entries.length ? yield* transcripts(home) : new Map<string, string>()
  const out: LocalSession[] = []
  for (const e of entries) {
    const proc = procs.get(e.pid)
    // a file left behind by a process that is gone (or whose pid now belongs to another program)
    if (!sameProcess(proc, e.procStart)) continue
    const path = files.get(e.sessionId)
    const t = path ? yield* readTail(path, CLAUDE, scan) : null
    const status = CLAUDE_STATUS[e.status] ?? 'idle'
    const last = t?.last ?? null
    const busySince = Math.max(last ?? 0, e.statusUpdatedAt ?? 0)
    out.push({
      agent: 'claude',
      id: e.sessionId,
      pid: e.pid,
      name: e.name,
      cwd: e.cwd,
      status,
      status_since: iso(e.statusUpdatedAt),
      started_at: iso(e.startedAt),
      last_activity_at: iso(last),
      model: t?.model ?? null,
      billing: billingOf(
        proc,
        ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
        ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'],
      ),
      tokens_5m: sumSince(t?.turns ?? [], scan.now - FIVE_MIN),
      tokens_1h: sumSince(t?.turns ?? [], scan.now - HOUR),
      quiet: status !== 'idle' && busySince > 0 && scan.now - busySince > QUIET_MS,
      run_id: scan.runOf(e.pid),
      // only a process known by its start time is signalled: the pid alone may be another's
      stoppable: e.procStart !== null,
    })
  }
  return out
})

// ---------------------------------------------------------------- Codex

const LSOF_TIMEOUT_MS = 5000

/**
 * The directory a process works in: `/proc` says on Linux, `lsof` elsewhere. Null when neither
 * does (a machine without `lsof`, or one that does not answer in time): the process is listed
 * still, only not matched to its conversation.
 */
const cwdOf = Effect.fnUntraced(function* (pid: number) {
  if (process.platform === 'linux') {
    const link = `/proc/${String(pid)}/cwd`
    return yield* tryFile('readlink', link, () => readlink(link)).pipe(
      Effect.orElseSucceed(() => null),
    )
  }
  // no answer from `lsof`, whatever went wrong (not there, not started): no directory
  const r = yield* exec(['lsof', '-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
    cwd: '/',
    timeoutMs: LSOF_TIMEOUT_MS,
  }).pipe(Effect.catchCause(() => Effect.succeed(null)))
  return (r && /^n(.+)$/m.exec(r.stdout)?.[1]) ?? null
})

/**
 * Codex processes of their own (the terminal's `codex`, `codex exec`), not the app's server, each
 * with the directory it works in.
 */
const codexProcesses = Effect.fn('local-sessions.codexProcesses')(function* () {
  // no answer from `ps`: no process is known, and a conversation with a turn going is listed still
  const r = yield* ps(['-Ao', 'pid=,command=']).pipe(Effect.catchCause(() => Effect.succeed(null)))
  const pids: number[] = []
  for (const line of (r?.stdout ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)(.*)$/.exec(line)
    if (!m) continue
    const bin = m[2] ?? ''
    if (!/(^|\/)codex$/.test(bin) || /\bapp-server\b/.test(m[3] ?? '')) continue
    pids.push(Number(m[1]))
  }
  // asked together: one that does not answer costs its own wait, not one for each
  return new Map(
    yield* Effect.all(
      pids.map((pid) => cwdOf(pid).pipe(Effect.map((cwd) => [pid, cwd] as const))),
      { concurrency: 'unbounded' },
    ),
  )
})

/** How Codex is signed in: `auth.json`'s mode (a ChatGPT plan, or an API key). */
const signInOf = (auth: Record<string, unknown>): Billing => {
  const mode = str(auth['auth_mode'])
  if (mode === 'chatgpt') return 'subscription'
  if (mode === 'apikey' || str(auth['OPENAI_API_KEY'])) return 'api'
  return 'unknown'
}

const codexSignIn = Effect.fn('local-sessions.codexSignIn')(function* (home: string) {
  return signInOf(record(yield* readJson(join(home, 'auth.json'))))
})

type CodexContext = {
  byCwd: Map<string, number[]>
  /** Processes already given a conversation: one each. */
  claimed: Set<number>
  procs: Map<number, Proc>
  signIn: Billing
}

type CodexMeta = { id: string; cwd: string; startedAt: string | null }

/** Each Codex file's first line, kept: it is written when the conversation begins, and not again. */
const metas = new Map<string, CodexMeta>()

/** The first line of a Codex session file: which conversation, where, and from what. */
const codexMeta = Effect.fnUntraced(function* (path: string, scan: Scan) {
  scan.read.add(path)
  const kept = metas.get(path)
  if (kept) return kept
  // the first line only: the file after it is megabytes, and this is asked every few seconds
  const head = lineOf(yield* firstLine(path).pipe(Effect.orElseSucceed(() => null))) ?? {}
  const meta = record(head['payload'])
  const id = str(meta['id'])
  const cwd = str(meta['cwd'])
  if (head['type'] !== 'session_meta' || !id || !cwd) return null
  const found: CodexMeta = { id, cwd, startedAt: str(meta['timestamp']) }
  metas.set(path, found)
  return found
})

/** One Codex conversation, when it has a process of its own or a turn going; null otherwise. */
const codexSession = Effect.fnUntraced(function* (path: string, scan: Scan, c: CodexContext) {
  const meta = yield* codexMeta(path, scan)
  const t = meta ? yield* readTail(path, CODEX, scan) : null
  if (!meta || !t) return null
  // the newest conversation in a folder belongs to the one codex process working there, if one is
  const pids = (c.byCwd.get(meta.cwd) ?? []).filter((p) => !c.claimed.has(p))
  const pid = pids.length === 1 ? (pids[0] ?? null) : null
  if (pid !== null) c.claimed.add(pid)
  const last = t.last
  const open = t.open !== null && scan.now - (last ?? 0) < CODEX_STALE_MS
  if (pid === null && !open) return null
  const proc = pid === null ? undefined : c.procs.get(pid)
  const keyed = billingOf(proc, ['OPENAI_API_KEY', 'CODEX_API_KEY'], []) === 'api'
  const session: LocalSession = {
    agent: 'codex',
    id: meta.id,
    pid,
    name: `${meta.cwd.split('/').pop() ?? meta.cwd} (${meta.id.slice(-6)})`,
    cwd: meta.cwd,
    status: open ? 'working' : 'idle',
    status_since: open ? iso(t.open) : null,
    started_at: meta.startedAt,
    last_activity_at: iso(last),
    model: t.model,
    billing: keyed ? 'api' : c.signIn,
    tokens_5m: sumSince(t.turns, scan.now - FIVE_MIN),
    tokens_1h: sumSince(t.turns, scan.now - HOUR),
    quiet: open && last !== null && scan.now - last > QUIET_MS,
    run_id: pid === null ? null : scan.runOf(pid),
    stoppable: pid !== null,
  }
  return session
})

const codexSessions = Effect.fn('local-sessions.codexSessions')(function* (scan: Scan) {
  const home = codexHome()
  const files = (yield* recentSessions(join(home, 'sessions'))).filter(
    (f) => scan.now - f.mtime < 24 * HOUR,
  )
  const running = yield* codexProcesses()
  const byCwd = new Map<string, number[]>()
  for (const [pid, cwd] of running)
    if (cwd !== null) byCwd.set(cwd, [...(byCwd.get(cwd) ?? []), pid])
  const procs = yield* processes([...running.keys()])
  const signIn = yield* codexSignIn(home)
  const out: LocalSession[] = []
  const claimed = new Set<number>()
  for (const file of files) {
    const found = yield* codexSession(file.path, scan, { byCwd, claimed, procs, signIn })
    if (found) out.push(found)
  }
  // a codex open with no conversation of the last day, or whose directory could not be told:
  // idle, and still its own process to end
  for (const [pid, cwd] of running)
    if (!claimed.has(pid)) out.push(codexProcessOnly(pid, cwd, signIn, scan.runOf(pid)))
  return out
})

/** The folder a process works in, by its last name; `codex` when that could not be told. */
const folderName = (cwd: string | null) => {
  const last = cwd?.split('/').pop()
  return last === undefined || last === '' ? 'codex' : last
}

const codexProcessOnly = (
  pid: number,
  cwd: string | null,
  billing: Billing,
  runId: number | null,
): LocalSession => ({
  agent: 'codex',
  id: `process-${String(pid)}`,
  pid,
  name: folderName(cwd),
  cwd: cwd ?? '',
  status: 'idle',
  status_since: null,
  started_at: null,
  last_activity_at: null,
  model: null,
  billing,
  tokens_5m: none(),
  tokens_1h: none(),
  quiet: false,
  run_id: runId,
  stoppable: true,
})

// ---------------------------------------------------------------- the list, and Stop

const ORDER: Record<SessionStatus, number> = { working: 0, shell: 1, idle: 2 }

/** What is kept of files the reading did not look at (gone, or no longer listed) is let go. */
const forget = (kept: Map<string, unknown>, read: ReadonlySet<string>) => {
  for (const path of kept.keys()) if (!read.has(path)) kept.delete(path)
}

const readMachine = Effect.fn('local-sessions.readMachine')(function* (
  runOf: (pid: number) => number | null,
) {
  const scan: Scan = { now: Date.now(), runOf, read: new Set() }
  // a tool whose files or processes could not be read at all, whatever went wrong, is left out:
  // the other's sessions are listed still
  const [claude, codex] = yield* Effect.all(
    [
      claudeSessions(scan).pipe(Effect.catchCause(() => Effect.succeed<LocalSession[]>([]))),
      codexSessions(scan).pipe(Effect.catchCause(() => Effect.succeed<LocalSession[]>([]))),
    ],
    { concurrency: 'unbounded' },
  )
  forget(tails, scan.read)
  forget(metas, scan.read)
  return [...claude, ...codex].sort(
    (a, b) =>
      ORDER[a.status] - ORDER[b.status] ||
      (b.last_activity_at ?? '').localeCompare(a.last_activity_at ?? ''),
  )
})

/** The reading that is going, for whoever asks meanwhile; null between two of them. */
let reading: Deferred.Deferred<LocalSession[]> | null = null

/**
 * Every Claude Code and Codex session open on this machine, working ones first. `runOf` names the
 * kammacron run a process belongs to, when it is one of kammacron's (none is, when omitted). One
 * reading at a time: a page asks every few seconds whether the last has answered or not, and what
 * is kept of each file is read on by one of them only; whoever asks meanwhile gets the reading
 * that is going.
 */
export const localSessions = Effect.fn('local-sessions.localSessions')(function* (
  runOf?: (pid: number) => number | null,
) {
  if (reading) return yield* Deferred.await(reading)
  const mine = Deferred.makeUnsafe<LocalSession[]>()
  reading = mine
  return yield* readMachine(runOf ?? (() => null)).pipe(
    Effect.onExit((exit) => {
      reading = null
      return Deferred.done(mine, exit)
    }),
  )
})

/**
 * Whether the process still runs. One that has exited but that its parent has not yet waited for
 * (a zombie, `Z` in ps) answers a signal still: it counts as gone, since it runs nothing.
 */
const alive = Effect.fnUntraced(function* (pid: number) {
  try {
    process.kill(pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  const r = yield* ps(['-o', 'stat=', '-p', String(pid)]).pipe(
    Effect.catchCause(() => Effect.succeed(null)),
  )
  // `ps` answers 1 for a pid that is gone; when it did not answer at all, nothing says it is
  if (!r || (r.code !== 0 && r.code !== 1)) return true
  const state = r.stdout.trim()
  return state !== '' && !state.startsWith('Z')
})

/**
 * Ends a session's process, as Ctrl+C twice would: SIGINT (the conversation is kept, and
 * `claude --resume` or `codex resume` takes it up again), then SIGTERM, then SIGKILL, a few
 * seconds apart, until it is gone. Only a pid the list gives now: never any process at all.
 * `wait` is the pause between two looks at the process (a sleep, when omitted).
 */
export const stopProcess = Effect.fn('local-sessions.stopProcess')(function* (
  pid: number,
  wait?: (ms: number) => Effect.Effect<unknown>,
) {
  const pause = wait ?? ((ms: number) => Effect.sleep(ms))
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGKILL'] as const) {
    try {
      process.kill(pid, signal)
    } catch {
      return true // gone already
    }
    for (let i = 0; i < 15; i++) {
      yield* pause(200)
      if (!(yield* alive(pid))) return true
    }
  }
  return !(yield* alive(pid))
})

/** Kammacron's own sessions stop through their run so the card goes back. */
const stopSession = Effect.fn('local-sessions.stopSession')(function* (
  session: LocalSession,
  stopRun: (id: number) => boolean,
) {
  if (session.run_id !== null && stopRun(session.run_id)) return true
  if (!session.stoppable || session.pid === null) return false
  return yield* stopProcess(session.pid)
})

/** Ends one session of the list as it is now; refused for one with no process surely its own. */
export const stopLocalSession = Effect.fn('local-sessions.stopLocalSession')(function* (
  runOf: (pid: number) => number | null,
  stopRun: (id: number) => boolean,
  target: Pick<LocalSession, 'agent' | 'id'>,
) {
  const sessions = yield* localSessions(runOf)
  const session = sessions.find((s) => s.agent === target.agent && s.id === target.id)
  if (!session) return yield* notFound('session', target.id)
  if (!session.stoppable && session.run_id === null)
    return yield* conflict(
      'NOT_STOPPABLE',
      'this session has no process that is surely its own to end',
    )
  return { stopped: yield* stopSession(session, stopRun) }
})

/** Ends every session that is working or in a command, together; says which it could not. */
export const stopWorkingSessions = Effect.fn('local-sessions.stopWorkingSessions')(function* (
  runOf: (pid: number) => number | null,
  stopRun: (id: number) => boolean,
) {
  const sessions = yield* localSessions(runOf)
  const going = sessions.filter((s) => s.status !== 'idle')
  const results = yield* Effect.all(
    going.map((s) =>
      stopSession(s, stopRun).pipe(Effect.map((stopped) => ({ id: s.id, stopped }))),
    ),
    { concurrency: 'unbounded' },
  )
  return {
    stopped: results.filter((r) => r.stopped).map((r) => r.id),
    left: results.filter((r) => !r.stopped).map((r) => r.id),
  }
})
