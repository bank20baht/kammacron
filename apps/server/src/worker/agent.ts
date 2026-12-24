import { appendFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import type { Agent, schedules } from '../db/schema'
import { newToken } from '../secrets'
import { claudeAgents, type ClaudeAgent } from '../services/agents'
import { addAlert } from '../services/alerts'
import { autopilotCards } from '../services/cards'
import type { Project } from '../services/projects'
import { addRunEvent, createRun, endStep, startStep, updateRun, type Run } from '../services/runs'
import { claudeWindows, codexLimits, leftoverHeld, quotaHeld, resumeAt } from '../services/limits'
import { getSettings } from '../services/settings'
import { spawnClaude, type AgentSpawn, type ClaudeResult } from './claude'
import { spawnCodex } from './codex'
import { agentHeld, childEnv, holdAgent, openRun, type RunHandle, type WorkerEnv } from './env'
import { handBack, handoverNote, releaseRunClaims, headOf } from './handoff'
import { resetFromText } from './limit-text'
import { agentPrompt, agentRules } from './prompt'
import {
  claudeBaseArgs,
  isDir,
  mcpConfigPath,
  projectRules,
  secretsOf,
  toolLists,
  trackRun,
  writeMcpConfig,
} from './runner'
import { dual } from '../effect/bridge'

type Schedule = typeof schedules.$inferSelect

/** How an agent schedule's time ended: the run it made, or why it made none. */
export type AgentOutcome = { run: Run | null; result: string }

/** What a spawn needs beyond the agent's own arguments. */
type Common = Omit<AgentSpawn, 'bin' | 'args'>

/**
 * The schedule's Claude Code agent, read by kammacron itself: Claude runs without the project's
 * settings (`--setting-sources user`) and would not find a project's agent. Null when the schedule
 * names none; it throws when the agent is gone, and the run fails saying so.
 */
const scheduleAgent = async (schedule: Schedule, dir: string) => {
  if (!schedule.claude_agent) return null
  const agent = (await dual(claudeAgents(dir))).find((a) => a.name === schedule.claude_agent)
  if (!agent) throw new Error(`no Claude Code agent "${schedule.claude_agent}" any more`)
  return agent
}

/**
 * An agent as `--agents` takes it. One that names its tools gets the board's MCP (and the
 * approved servers') too, or it could not reach the board.
 */
const agentsJson = (agent: ClaudeAgent, servers: readonly string[], model: string | null) => {
  const tools = agent.tools && [
    ...agent.tools,
    'mcp__kammacron',
    ...servers.map((name) => `mcp__${name}`),
  ]
  return JSON.stringify({
    [agent.name]: {
      description: agent.description || agent.name,
      prompt: agent.prompt,
      ...(tools ? { tools } : {}),
      ...(model ? { model } : {}),
    },
  })
}

/**
 * `claude -p` with the schedule's prompt, the worker's tool allowlist and the board's MCP; as the
 * schedule's Claude Code agent when it names one. The model is the schedule's, else the agent's,
 * else the project's.
 */
const claudeSpawn = async (
  env: WorkerEnv,
  project: Project,
  schedule: Schedule,
  dir: string,
  token: string,
  rules: string,
  common: Common,
) => {
  const mcp = await dual(writeMcpConfig(env, project, dir, token))
  const tools = toolLists(
    project,
    { kind: 'claude', name: schedule.name },
    mcp.servers,
    env.dataDir,
  )
  const agent = await scheduleAgent(schedule, dir)
  const model = schedule.model ?? agent?.model ?? project.model
  return spawnClaude({
    ...common,
    bin: env.claudeBin,
    args: [
      ...claudeBaseArgs({
        maxTurns: project.max_turns,
        tools,
        mcpPath: mcp.path,
        systemPrompt: rules,
      }),
      ...(agent ? ['--agents', agentsJson(agent, mcp.servers, model), '--agent', agent.name] : []),
      ...(model ? ['--model', model] : []),
    ],
  })
}

/** A TOML string for `codex -c key=value` (JSON's string syntax is TOML's basic string). */
const toml = (value: string) => JSON.stringify(value)

/**
 * `codex exec` in the project directory: its sandbox may write the directory only, it never stops
 * to ask, and it reaches the board through kammacron's MCP with the run's own token.
 */
const codexSpawn = (
  env: WorkerEnv,
  schedule: Schedule,
  dir: string,
  token: string,
  rules: string,
  common: Common,
) =>
  spawnCodex({
    ...common,
    // Codex has no flag for more system prompt: the rules go first in the prompt
    prompt: `${rules}\n\n${common.prompt}`,
    env: { ...common.env, KAMMACRON_RUN_TOKEN: token },
    bin: env.codexBin,
    args: [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--cd',
      dir,
      '--sandbox',
      'workspace-write',
      '-c',
      `approval_policy=${toml('never')}`,
      '-c',
      `mcp_servers.kammacron.url=${toml(`${env.serverUrl()}/mcp`)}`,
      '-c',
      `mcp_servers.kammacron.bearer_token_env_var=${toml('KAMMACRON_RUN_TOKEN')}`,
      ...(schedule.model ? ['--model', schedule.model] : []),
      '-', // the prompt is on stdin
    ],
  })

const NAMES = { claude: 'Claude', codex: 'Codex' } as const

/**
 * The agent's sign-in or usage limit: its schedules wait as Claude's cards do, an hour or until the
 * spent window resets (Claude's from its stream, Codex's from its own session files).
 */
const holdIfOut = async (
  env: WorkerEnv,
  project: Project,
  schedule: Schedule,
  agent: Agent,
  r: ClaudeResult,
) => {
  if (r.errorKind !== 'auth' && r.errorKind !== 'rate_limit') return
  if (r.errorKind === 'auth') holdAgent(env, agent, `${NAMES[agent]} is not signed in`)
  else {
    const windows =
      agent === 'claude' ? claudeWindows(r.rateLimit) : (await dual(codexLimits())).windows
    // the windows' reset, else the one its message names, else an hour
    const until = resumeAt(windows) ?? resetFromText(r.error ?? '')
    holdAgent(env, agent, `${NAMES[agent]} usage limit reached`, until)
  }
  await dual(
    addAlert(env.db, {
      level: 'warning',
      project_id: project.id,
      message: `${project.name}: schedule "${schedule.name}": ${r.error ?? r.errorKind}`,
    }),
  )
}

const statusOf = (r: ClaudeResult, halted: RunHandle['halted']): Run['status'] => {
  if (r.errorKind === 'stopped') return halted ? 'stopped' : 'stale'
  return r.errorKind ? 'failed' : 'succeeded'
}

/** Why the agent's runs wait now: its sign-in or limit as the worker saw it, a spent window, the pace. */
const heldFor = async (env: WorkerEnv, agent: Agent) =>
  agentHeld(env, agent) ?? (await dual(quotaHeld(env.db, agent)))

/** A run that ended for want of the agent itself, which the other agent may take over. */
const outOfAgent = (kind: ClaudeResult['errorKind']) => kind === 'rate_limit' || kind === 'auth'

/**
 * One time of an agent schedule: Claude or Codex in the project directory with the schedule's
 * prompt, as one run with one step and no card of its own. With `use_board`, the prompt carries
 * the open auto-pilot cards and how to take one; the board's MCP tools are there either way, so
 * a prompt can ask for the board in its own words.
 *
 * With a `fallback_agent`, the other agent runs the same prompt when the schedule's own is held
 * (its usage limit, its sign-in) or its run ends at one; the cards that run held are handed over
 * with a note of where it stopped.
 */
export const runAgentSchedule = async (
  env: WorkerEnv,
  project: Project,
  schedule: Schedule,
): Promise<AgentOutcome> => {
  const first = schedule.agent ?? 'claude'
  const other =
    schedule.fallback_agent && schedule.fallback_agent !== first ? schedule.fallback_agent : null
  const dir = project.repo_path
  if (!dir) return { run: null, result: 'skipped: no directory' }
  if (!(await dual(isDir(dir)))) return { run: null, result: `skipped: ${dir} does not exist` }
  if (schedule.leftover) {
    // only usage that would go unused: its window's reading says whether this is the time
    const waits = await dual(leftoverHeld(env.db, first, schedule.leftover))
    if (waits) return { run: null, result: `waits: ${waits}` }
  }
  const held = await heldFor(env, first)
  const ran = held ? null : await runAs(env, project, schedule, first, dir, null)
  if (ran && !outOfAgent(ran.errorKind)) return ran
  if (!other) return ran ?? { run: null, result: `waits: ${String(held)}` }
  if (env.stopping || (await dual(getSettings(env.db))).paused)
    return ran ?? { run: null, result: 'paused' }
  const otherHeld = await heldFor(env, other)
  if (otherHeld) return ran ?? { run: null, result: `waits: ${String(held)}; ${otherHeld}` }
  const why = agentHeld(env, first) ?? held ?? `${NAMES[first]} could not run`
  const taken = await runAs(env, project, schedule, other, dir, why)
  return { ...taken, result: `${other} for ${first}: ${taken.result}` }
}

/**
 * One run of the schedule by one agent. The fallback agent runs with its own default model and
 * as itself: the schedule's model and Claude Code agent are the first agent's.
 */
const runAs = async (
  env: WorkerEnv,
  project: Project,
  schedule: Schedule,
  agent: Agent,
  dir: string,
  /** Why the schedule's own agent is not running it, when this is the fallback. */
  takingOver: string | null,
): Promise<AgentOutcome & { errorKind: ClaudeResult['errorKind'] }> => {
  const as = takingOver === null ? schedule : { ...schedule, model: null, claude_agent: null }
  const logDir = join(env.dataDir, 'logs', 'runs')
  await mkdir(logDir, { recursive: true, mode: 0o700 })
  const created = await dual(
    createRun(env.db, {
      project_id: project.id,
      card_id: null,
      schedule_id: schedule.id,
      agent,
      log_path: null,
    }),
  )
  const logFile = join(logDir, `${String(created.id)}.jsonl`)
  let run = await dual(updateRun(env.db, created.id, { log_path: logFile }))
  const step = await dual(
    startStep(env.db, {
      run_id: run.id,
      position: 0,
      kind: agent,
      name: schedule.name,
      command: null,
    }),
  )
  const token = newToken()
  env.runTokens.set(token, { runId: run.id, projectId: project.id })
  const entry = openRun(env, run.id)
  try {
    const rules = agentRules({
      project,
      scheduleName: schedule.name,
      projectRules: await dual(projectRules(dir)),
      useBoard: schedule.use_board,
    })
    let seq = 0
    const environment = await dual(childEnv(env))
    const common: Common = {
      cwd: dir,
      env: environment,
      prompt: agentPrompt({
        prompt: schedule.prompt ?? '',
        cards: schedule.use_board ? await dual(autopilotCards(env.db, project.id)) : null,
        takingOver:
          takingOver === null ? null : { agent: schedule.agent ?? 'claude', why: takingOver },
      }),
      secrets: secretsOf(env, run.id),
      timeoutMs: (await dual(getSettings(env.db))).stale_minutes * 60_000,
      onLine: (line) => appendFile(logFile, `${line}\n`),
      onEvent: async (event) => {
        seq += 1
        await dual(addRunEvent(env.db, run.id, seq, event))
      },
    }
    const head = await dual(headOf(dir, environment))
    const handle =
      agent === 'codex'
        ? codexSpawn(env, as, dir, token, rules, common)
        : await claudeSpawn(env, project, as, dir, token, rules, common)
    const result = await dual(trackRun(env, run.id, entry, handle))
    await holdIfOut(env, project, schedule, agent, result)
    if (result.errorKind === 'rate_limit') {
      // the cards it took: where it stopped, on each, and each back to todo for the next run
      await dual(
        handBack(env, run.id, async () =>
          dual(
            handoverNote(env, {
              runId: run.id,
              agent,
              why: agentHeld(env, agent) ?? 'its usage limit',
              dir,
              began: head,
              childEnv: environment,
            }),
          ),
        ),
      )
    }
    const status = statusOf(result, entry.halted)
    run = await dual(
      updateRun(env.db, run.id, {
        status,
        ended_at: new Date(),
        num_turns: result.numTurns,
        cost_usd: result.costUsd,
        usage: result.usage,
        session_id: result.sessionId,
        summary: result.summary,
        permission_denials: result.permissionDenials,
        exit_code: result.exitCode,
        error: result.error,
        error_kind: result.errorKind,
      }),
    )
    await dual(
      endStep(env.db, step.id, {
        status: status === 'succeeded' ? 'succeeded' : status === 'failed' ? 'failed' : 'stopped',
        exit_code: result.exitCode,
      }),
    )
    if (status === 'failed')
      await dual(
        env.notify(
          `${schedule.name} failed`,
          `${project.name}: run ${String(run.id)}, ${result.errorKind ?? 'error'}`,
        ),
      )
    return { run, result: `run ${String(run.id)} ${status}`, errorKind: result.errorKind }
  } catch (error) {
    // the executable is not there, or the directory went away under it
    const message = error instanceof Error ? error.message : String(error)
    run = await dual(
      updateRun(env.db, run.id, {
        status: 'failed',
        ended_at: new Date(),
        error: `could not start ${agent}: ${message}`.slice(0, 2000),
        error_kind: 'crash',
      }),
    )
    await dual(endStep(env.db, step.id, { status: 'failed' }))
    return { run, result: `run ${String(run.id)} failed`, errorKind: 'crash' }
  } finally {
    env.handles.delete(run.id)
    env.runTokens.delete(token)
    await dual(releaseRunClaims(env.db, run.id))
    if (agent === 'claude') await rm(mcpConfigPath(env, project), { force: true })
  }
}
