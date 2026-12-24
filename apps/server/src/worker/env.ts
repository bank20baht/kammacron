import { Effect } from 'effect'
import type { RunScope } from '../auth'
import type { Db } from '../db'
import type { Agent } from '../db/schema'
import { getSettings } from '../services/settings'

/** Who ended a run early: a person's Stop, or kammacron itself stopping. */
export type HaltedBy = 'user' | 'shutdown'

/**
 * A run going now, from its claim to its end, as Stop and shutdown reach it: `claude -p` or a shell
 * command while a step goes, and the run itself between two steps, so the next one does not start.
 */
export type RunHandle = {
  /** Set once, by the first to ask; null while nobody has. */
  halted: HaltedBy | null
  /** Ends the step going now; null between steps. */
  stop: (() => void) | null
  /** The process of the step going now, so the machine's session list can name its run. */
  pid?: number | undefined
}

/** Makes a run reachable by Stop; one that begins while kammacron stops is halted from the start. */
export const openRun = (env: WorkerEnv, runId: number) => {
  const entry: RunHandle = { halted: env.stopping ? 'shutdown' : null, stop: null }
  env.handles.set(runId, entry)
  return entry
}

/** Ends the step going now, and keeps the next from starting. */
export const haltRun = (entry: RunHandle, by: HaltedBy) => {
  entry.halted ??= by
  entry.stop?.()
}

/** Until when an agent's runs wait, and why. */
type Hold = { until: number; reason: string }

/** Claude's trouble is Claude's alone: not signed in, or out of quota, holds its steps only. */
type ClaudeState = {
  hold: Hold | null
  /** The person has been told it is not signed in; again only after it has worked. */
  told: boolean
}

const HOLD_MS = 60 * 60_000

/** Until the time given (a spent window's reset), else for an hour. */
export const holdAgent = (
  env: WorkerEnv,
  agent: Agent,
  reason: string,
  until: number | null = null,
) => {
  env[agent].hold = { until: until ?? Date.now() + HOLD_MS, reason }
}

export const holdClaude = (env: WorkerEnv, reason: string, until: number | null = null) => {
  holdAgent(env, 'claude', reason, until)
}

/** The reason, while the agent's runs are held. */
export const agentHeld = (env: WorkerEnv, agent: Agent) => {
  const hold = env[agent].hold
  return hold && hold.until > Date.now() ? hold.reason : null
}

/** The reason, while Claude steps are held. */
export const claudeHeld = (env: WorkerEnv) => agentHeld(env, 'claude')

export type WorkerEnv = {
  db: Db
  dataDir: string
  /** Why Claude steps are waiting, when they are; commands never wait for this. */
  claude: ClaudeState
  /** Why Codex runs are waiting (not signed in, a spent window), when they are. */
  codex: { hold: Hold | null }
  /** Tokens of the runs going now: each reaches the MCP tools, for its own card. */
  runTokens: Map<string, RunScope>
  /** Where the worker's MCP client reaches this server. */
  serverUrl: () => string
  apiToken: () => string
  /** The `claude` executable. */
  claudeBin: string
  /** The `codex` executable. */
  codexBin: string
  notify: (title: string, message: string) => Promise<void>
  /** Runs in flight, so Stop can reach them. */
  handles: Map<number, RunHandle>
  /** kammacron is stopping: a run that begins now ends before its first step. */
  stopping: boolean
  /** How long a failing command waits before its first retry (the second waits twice that); 5 s unless set. */
  retryDelayMs?: number | undefined
}

/** KAMMACRON_PASS_ENV: more variable names to hand on to what the worker starts (comma separated). */
const passedNames = () =>
  (process.env['KAMMACRON_PASS_ENV'] ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)

/** The values among them that are named like a secret: kept out of what runs print. */
export const passedSecrets = () =>
  passedNames()
    .filter((name) => /TOKEN|KEY|SECRET|PASSWORD/i.test(name))
    .flatMap((name) => process.env[name] ?? [])

/**
 * The process environment of everything the worker starts: a short allowlist and the saved PATH.
 * kammacron knows no tool's credentials; what a command logs in with is that command's own.
 */
export const childEnv = Effect.fn('env.childEnv')(function* (env: WorkerEnv) {
  const settings = yield* getSettings(env.db)
  const base: Record<string, string> = {}
  for (const name of [
    'HOME',
    'USER',
    'LOGNAME',
    'SHELL',
    'LANG',
    'LC_ALL',
    'TMPDIR',
    'TERM',
    'SSH_AUTH_SOCK',
    ...passedNames(),
  ]) {
    const value = process.env[name]
    if (value !== undefined) base[name] = value
  }
  base['PATH'] = settings.worker_path ?? process.env['PATH'] ?? '/usr/local/bin:/usr/bin:/bin'
  base['GIT_TERMINAL_PROMPT'] = '0'
  return base
})
