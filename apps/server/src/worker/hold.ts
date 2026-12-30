import { Effect } from 'effect'

import type { Agent } from '../db/schema'
import { fromTask } from '../effect/run'
import { addAlert } from '../services/alerts'
import { claudeWindows, codexLimits, resumeAt } from '../services/limits'
import type { ClaudeResult } from './claude'
import { holdAgent, type WorkerEnv } from './env'
import { resetFromText } from './limit-text'

export const AGENT_NAMES = { claude: 'Claude', codex: 'Codex' } as const

const SIGN_IN = { claude: 'run `claude` and sign in', codex: 'run `codex login`' } as const

const signedOut = (agent: Agent) => `${AGENT_NAMES[agent]} is not signed in`

/** The agent is not signed in: its runs wait an hour, a card's and a cron job's alike. */
export const holdSignedOut = (env: WorkerEnv, agent: Agent) => {
  holdAgent(env, agent, signedOut(agent))
}

/**
 * Tells the person how to sign in, once until the agent has worked again. Apart from the hold: a
 * notification may take ten seconds, and a card goes back to todo before it, not after.
 */
export const tellSignedOut = Effect.fn('hold.tellSignedOut')(function* (
  env: WorkerEnv,
  agent: Agent,
  runId: number,
) {
  if (env[agent].told) return
  env[agent].told = true
  const reason = signedOut(agent)
  const message = `${reason} (or its sign-in expired): what needs it waits, everything else runs. On this machine, as the user kammacron runs as, ${SIGN_IN[agent]}; then Run now, or wait for the hourly retry.`
  yield* addAlert(env.db, { level: 'error', run_id: runId, message })
  yield* fromTask('hold.tellSignedOut', () => env.notify(`kammacron: ${reason}`, message))
})

/**
 * The agent is out of usage: its runs wait until the spent window resets (Claude's from its
 * stream, Codex's from its own session files), else until the time its message names, else an
 * hour. Until when; null for the hour.
 */
export const holdSpent = Effect.fn('hold.holdSpent')(function* (
  env: WorkerEnv,
  agent: Agent,
  result: ClaudeResult,
) {
  const windows =
    agent === 'claude' ? claudeWindows(result.rateLimit) : (yield* codexLimits()).windows
  const until = resumeAt(windows) ?? resetFromText(result.error ?? '')
  holdAgent(env, agent, `${AGENT_NAMES[agent]} usage limit reached`, until)
  return until
})
