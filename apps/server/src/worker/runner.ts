import { appendFile, copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { and, eq, isNotNull } from 'drizzle-orm'

import {
  cards,
  schedules,
  DEFAULT_PLAYBOOK_NAME,
  DEFAULT_PLAYBOOKS,
  PLAYBOOK_TAG,
  type ClaudeStep,
  type PlaybookStep,
  type RunStep,
} from '../db/schema'
import { newToken } from '../secrets'
import { addAlert } from '../services/alerts'
import { attachmentPath, cardAttachments } from '../services/attachments'
import {
  addComment,
  claimCard,
  getCard,
  moveCard,
  pickableCards,
  sendBack,
  type Card,
} from '../services/cards'
import { conflict } from '../services/errors'
import type { Project } from '../services/projects'
import {
  addRunEvent,
  createRun,
  endStep,
  previousRuns,
  skipSteps,
  startStep,
  stopRunningSteps,
  updateRun,
  type Run,
} from '../services/runs'
import { claudeWindows, localTime, recordClaudeLimits, resumeAt } from '../services/limits'
import { getSettings } from '../services/settings'
import { spawnClaude, type ClaudeResult } from './claude'
import {
  childEnv,
  holdClaude,
  openRun,
  passedSecrets,
  type HaltedBy,
  type RunHandle,
  type WorkerEnv,
} from './env'
import { handBack, handoverNote, headOf } from './handoff'
import { resetFromText } from './limit-text'
import { approvedServers, type McpServer } from './mcp-approvals'
import { indented, recentComments, taskPrompt, workerRules } from './prompt'
import { spawnShell } from './shell'
import { dual } from '../effect/bridge'

/**
 * The tools of a Claude step. Exact for everything but git, where the project's own instructions
 * decide the workflow (branches, worktrees, pushes); what could lose work stays refused.
 */
export const toolLists = (
  project: Project,
  step: ClaudeStep,
  mcpServers: readonly string[],
  dataDir?: string,
) => {
  const allowed = [
    // Reading the directory (and attachments) needs no rule; writing is for the directory only
    // (`Edit` rules cover Write). Grep and Glob exist only when named, and bare they search anywhere.
    'Edit(./**)',
    'Glob(./**)',
    'Grep(./**)',
    'mcp__kammacron',
    ...mcpServers.map((name) => `mcp__${name}`),
    ...[
      'status',
      'diff',
      'log',
      'show',
      'add',
      'commit',
      'fetch',
      'pull',
      'push',
      'rebase',
      'merge',
      'cherry-pick',
      'revert',
      'restore',
      'checkout',
      'switch',
      'branch',
      'worktree',
      'tag',
      'rev-parse',
      'stash',
      'merge-base',
      'ls-files',
      'blame',
      'mv',
      'rm',
    ].map((cmd) => `Bash(git ${cmd}:*)`),
    ...project.allowed_bash,
    ...(step.allow ?? []),
    ...(project.web_tools ? ['WebSearch', 'WebFetch'] : []),
  ]
  const denied = [
    'Bash(git push --force:*)',
    'Bash(git push -f:*)',
    'Bash(git push --force-with-lease:*)',
    'Bash(git push --no-verify:*)',
    'Bash(git push --delete:*)',
    'Bash(git push --mirror:*)',
    'Bash(git push origin +:*)',
    'Bash(git push origin --force:*)',
    'Bash(git push origin -f:*)',
    'Bash(git commit --no-verify:*)',
    'Bash(git commit -n:*)',
    'Bash(git reset --hard:*)',
    'Bash(git clean:*)',
    'Bash(git filter-branch:*)',
    'Bash(git branch -D:*)',
    'Bash(git config:*)',
    'Bash(git remote:*)',
    'Bash(git -c:*)',
    // the same, with the flag later in the line
    'Bash(git push * --force*)',
    'Bash(git push * -f*)',
    'Bash(git push * --delete*)',
    'Bash(git push * --mirror*)',
    'Bash(git push * +*)',
    'Bash(git * --no-verify*)',
    'Bash(git commit * -n*)',
    // git options that run any program
    'Bash(git rebase * --exec*)',
    'Bash(git rebase --exec*)',
    'Bash(git rebase * -x*)',
    'Bash(git rebase -x*)',
    // short flags written together, and the long one abbreviated
    'Bash(git rebase -fx*)',
    'Bash(git rebase -ix*)',
    'Bash(git rebase -qx*)',
    'Bash(git rebase -vx*)',
    'Bash(git rebase * --ex*)',
    'Bash(git rebase --ex*)',
    'Bash(git * --upload-pack*)',
    'Bash(git * --receive-pack*)',
    // The same options by the names git also takes them under: `push --exec` is `--receive-pack`,
    // and any long option may be cut to a prefix no other option of the command shares
    // (`fetch --upl=…`, `push --rece=…`, `push --e=…`). Each of these was run on a real git.
    'Bash(git push --e*)',
    'Bash(git push * --e*)',
    'Bash(git push --rece*)',
    'Bash(git push * --rece*)',
    'Bash(git fetch --upl*)',
    'Bash(git fetch * --upl*)',
    'Bash(git pull --upl*)',
    'Bash(git pull * --upl*)',
    // a remote branch is also deleted by `-d`, by `--delete` cut short, and by pushing nothing to
    // it (`git push origin :branch`); `--mirror` and `--no-verify` cut short are the same again
    'Bash(git push -d:*)',
    'Bash(git push * -d*)',
    'Bash(git push --de*)',
    'Bash(git push * --de*)',
    // (`:**`, not `:*`: a rule that ends in `:*` is read as the older prefix form, not as a wildcard)
    'Bash(git push * :**)',
    'Bash(git push --mi*)',
    'Bash(git push * --mi*)',
    'Bash(git * --no-veri*)',
    // `-n` written together with other short flags (`git commit -nm "…"`)
    'Bash(git commit -n*)',
    // what decides what a later run may do
    'Edit(./.claude/**)',
    'Edit(./.claude-worker/**)',
    'Edit(./.mcp.json)',
    'Edit(./.git/**)',
    // the install's own secrets and database (`//` is an absolute path in a permission rule)
    ...(dataDir
      ? ['secrets.json', 'server.json', 'db/**', 'mcp/**', 'mcp-approved/**'].flatMap((name) => {
          const path = `//${join(dataDir, name).replace(/^\/+/, '')}`
          return [`Read(${path})`, `Edit(${path})`]
        })
      : []),
  ]
  return { allowed, denied }
}

export const mcpConfigPath = (env: WorkerEnv, project: Project) =>
  join(env.dataDir, 'mcp', `${project.slug}.json`)

/** kammacron (with this run's own token) and the project's servers that Settings turned on. */
export const writeMcpConfig = async (
  env: WorkerEnv,
  project: Project,
  dir: string,
  token: string,
) => {
  const own = await dual(approvedServers(env.dataDir, project, dir))
  if (own.changed.length > 0)
    await dual(
      addAlert(env.db, {
        level: 'warning',
        project_id: project.id,
        message: `${project.name}: .mcp.json changed what ${own.changed.join(', ')} runs; left out until you save the project's MCP servers again`,
      }),
    )
  const servers: Record<string, McpServer> = {
    kammacron: {
      type: 'http',
      url: `${env.serverUrl()}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    },
    ...own.servers,
  }
  const path = mcpConfigPath(env, project)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(path, JSON.stringify({ mcpServers: servers }, null, 2), { mode: 0o600 })
  return { path, servers: Object.keys(own.servers) }
}

/** The token of a run that is going (never the owner's). */
const runTokenOf = (env: WorkerEnv, runId: number) =>
  [...env.runTokens].find(([, scope]) => scope.runId === runId)?.[0] ?? ''

/** Every string a run's output must not carry. */
export const secretsOf = (env: WorkerEnv, runId: number) =>
  [env.apiToken(), ...passedSecrets(), runTokenOf(env, runId)].filter(Boolean)

type Attachment = { filename: string; path: string }

const runDirOf = (env: WorkerEnv, runId: number) => join(env.dataDir, 'runs', String(runId))

/**
 * The run's own folder, outside the project: the card as markdown (for run steps) and its
 * attached files (for Claude). Gone when the run ends; the project directory is never written to.
 */
const prepareRunDir = async (env: WorkerEnv, runId: number, cardId: number) => {
  const dir = runDirOf(env, runId)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const full = await dual(getCard(env.db, cardId))
  const rows = await dual(cardAttachments(env.db, cardId))
  const attachments: Attachment[] = []
  if (rows.length > 0) await mkdir(join(dir, 'attachments'))
  for (const row of rows) {
    const name = `${row.id.slice(0, 8)}-${row.filename.replace(/[^\w.-]/g, '_')}`
    const path = join(dir, 'attachments', name)
    await copyFile(attachmentPath(join(env.dataDir, 'files'), row), path)
    attachments.push({ filename: row.filename, path })
  }
  const cardFile = join(dir, 'card.md')
  await writeFile(
    cardFile,
    [
      `# #${String(full.id)} ${full.title}`,
      '',
      full.body.trim(),
      ...recentComments(full.comments).kept.map(
        (c) =>
          `\n## ${c.author} (${new Date(c.created_at).toISOString()})\n\n    ${indented(c.body)}`,
      ),
      '',
    ].join('\n'),
  )
  return { dir, cardFile, attachments }
}

export type CardOutcome = {
  run: Run | null
  /** Why a Claude step ended early (auth and usage limits end the project's round). */
  errorKind?: ClaudeResult['errorKind']
  skipped?: string
}

/** Moves the card back to todo after a run that did not get to work, counting it as stale. */
const returnCard = async (
  env: WorkerEnv,
  cardId: number,
  countStale: boolean,
  staleReason: string,
) => {
  const [card] = await env.db.select().from(cards).where(eq(cards.id, cardId))
  if (card?.status !== 'doing') return
  const staleCount = card.stale_count + (countStale ? 1 : 0)
  await env.db.update(cards).set({ stale_count: staleCount }).where(eq(cards.id, cardId))
  if (countStale && staleCount >= 2)
    await dual(
      moveCard(env.db, cardId, {
        status: 'review',
        reason: `${staleReason} (twice; a person should look)`,
      }),
    )
  else await dual(moveCard(env.db, cardId, { status: 'todo' }))
}

/** Thrown inside the claim's transaction to undo the run row: someone else has the card. */
class Taken extends Error {}

/** The claim: a run row and the card's move to doing, together or not at all. */
const claim = async (
  env: WorkerEnv,
  project: Project,
  cardId: number,
  logDir: string,
  retry: boolean,
) =>
  env.db
    .transaction(async (tx) => {
      if (retry) {
        const [target] = await tx.select().from(cards).where(eq(cards.id, cardId)).for('update')
        if (target?.status === 'review') await dual(sendBack(tx, cardId, 'Retry requested'))
        const [eligible] = await dual(pickableCards(tx, project.id, 1, cardId))
        if (!eligible)
          throw conflict('UNAVAILABLE', 'The card is blocked or unavailable to the worker')
      }
      const [source] = await tx
        .select({ id: schedules.id })
        .from(schedules)
        .where(and(eq(schedules.last_card_id, cardId), isNotNull(schedules.playbook)))
        .limit(1)
      const run = await dual(
        createRun(tx, {
          project_id: project.id,
          card_id: cardId,
          schedule_id: source?.id ?? null,
          log_path: null,
        }),
      )
      const card = await dual(claimCard(tx, cardId, run.id))
      if (!card) throw new Taken()
      return {
        run: await dual(
          updateRun(tx, run.id, { log_path: join(logDir, `${String(run.id)}.jsonl`) }),
        ),
        card,
      }
    })
    .catch((error: unknown) => {
      if (error instanceof Taken) return null
      throw error
    })

/** Everything a step needs of the run it is in. */
type Context = {
  env: WorkerEnv
  project: Project
  card: Card
  dir: string
  run: Run
  steps: readonly PlaybookStep[]
  runDir: { dir: string; cardFile: string; attachments: Attachment[] }
  childEnvironment: Record<string, string>
  /** The commit checked out when the run began, for a handover note. */
  head: string | null
  logFile: string
  staleMinutes: number
  /** Events so far (one sequence across the run's Claude steps). */
  seq: { value: number }
  /** What Stop and shutdown reach of this run. */
  handle: RunHandle
  /** A Claude step moved the card to done, and steps after it are still to pass. */
  claudeDone: boolean
}

/** What a step printed (a run step), kept on its row. */
type Printed = { output?: string; exitCode?: number }

/** How a step ended, for the loop: go on, stop here, or the run is over already. */
type StepEnd = Printed &
  (
    | { next: true }
    | { handed: true }
    | { failed: string }
    | { interrupted: Run; errorKind: ClaudeResult['errorKind'] }
  )

/** Errors that are not the card's fault (token, usage limit, stop): the card goes back, untouched or counted. */
const settleInterrupted = async (ctx: Context, result: ClaudeResult): Promise<Run | null> => {
  const { env, project, card, run } = ctx
  if (result.errorKind === 'auth') {
    holdClaude(env, 'Claude is not signed in')
    await returnCard(env, card.id, false, '')
    if (!env.claude.told) {
      env.claude.told = true
      const message =
        'Claude is not signed in (or its sign-in expired): cards that need it wait, everything else runs. On this machine, as the user kammacron runs as, run `claude` and sign in; then Run now, or wait for the hourly retry.'
      await dual(addAlert(env.db, { level: 'error', run_id: run.id, message }))
      await dual(env.notify('kammacron: Claude is not signed in', message))
    }
    return dual(updateRun(env.db, run.id, { status: 'failed', ended_at: new Date() }))
  }
  if (result.errorKind === 'rate_limit') {
    const until = resumeAt(claudeWindows(result.rateLimit)) ?? resetFromText(result.error ?? '')
    holdClaude(env, 'Claude usage limit reached', until)
    const when = until === null ? 'in an hour' : `at ${localTime(until)}`
    // what it did so far, on the card, for the run that goes on with it
    await dual(
      handBack(
        env,
        run.id,
        () =>
          dual(
            handoverNote(env, {
              runId: run.id,
              agent: 'claude',
              why: `its usage limit; it is back ${when}`,
              dir: ctx.dir,
              began: ctx.head,
              childEnv: ctx.childEnvironment,
            }),
          ),
        [card.id],
      ),
    )
    await dual(
      addAlert(env.db, {
        level: 'info',
        project_id: project.id,
        run_id: run.id,
        message: `${project.name}: Claude usage limit reached; cards that need it try again ${when}`,
      }),
    )
    return dual(updateRun(env.db, run.id, { status: 'failed', ended_at: new Date() }))
  }
  if (result.errorKind === 'stopped') return stopRun(ctx)
  return null
}

/** Why a run ended before its playbook did, for the card. */
const stopReason = (halted: HaltedBy | null, staleMinutes: number) => {
  if (halted === 'user') return 'stopped by hand'
  if (halted === 'shutdown') return 'kammacron stopped while it ran'
  return `ran past ${String(staleMinutes)} minutes`
}

/**
 * Stopped by hand, past the stale time, or by kammacron itself stopping: the card back to todo,
 * counted unless it was kammacron, which is not the card's fault. One Claude had already called
 * done goes to review instead: the steps meant to check it have not passed.
 */
const stopRun = async (ctx: Context) => {
  const { env, card, run, handle } = ctx
  const reason = stopReason(handle.halted, ctx.staleMinutes)
  const [now] = await env.db.select().from(cards).where(eq(cards.id, card.id))
  if (ctx.claudeDone && now?.status === 'done')
    await dual(
      moveCard(env.db, card.id, {
        status: 'review',
        reason: `${reason}, before the rest of the playbook passed`,
      }),
    )
  else await returnCard(env, card.id, handle.halted !== 'shutdown', reason)
  return dual(
    updateRun(env.db, run.id, {
      status: handle.halted ? 'stopped' : 'stale',
      ended_at: new Date(),
      ...(handle.halted === 'shutdown' ? { error: reason, error_kind: 'stopped' } : {}),
    }),
  )
}

/** Keeps the step reachable by Stop while it goes. */
const track = <T>(ctx: Context, step: { stop: () => void; result: Promise<T> }) =>
  trackRun(ctx.env, ctx.run.id, ctx.handle, step)

/** Keeps the process of a run's step reachable by Stop while it goes. */
export const trackRun = async <T>(
  env: WorkerEnv,
  runId: number,
  entry: RunHandle,
  step: { stop: () => void; result: Promise<T>; pid?: number },
) => {
  entry.stop = step.stop
  entry.pid = step.pid
  // asked to stop while this step was being prepared
  if (entry.halted) step.stop()
  const result = await step.result.finally(() => {
    entry.stop = null
    entry.pid = undefined
  })
  // a Claude run says how much of its usage windows is spent: kept for the limits bar
  const rateLimit = (result as { rateLimit?: unknown } | null)?.rateLimit
  if (rateLimit) await dual(recordClaudeLimits(env.db, runId, rateLimit))
  return result
}

/** Where a project writes its instructions for Claude, in the order they are given. */
const RULE_FILES = ['CLAUDE.md', '.claude/CLAUDE.md', '.claude-worker/prompt.md']

/**
 * The project's instructions. Claude Code would read CLAUDE.md itself, but only together with the
 * directory's settings, which a run does not load; so kammacron hands the files over.
 */
export const projectRules = async (dir: string) => {
  const found: string[] = []
  for (const name of RULE_FILES) {
    const text = await readFile(join(dir, name), 'utf8').catch(() => '')
    if (text.trim()) found.push(`### ${name}\n${text.trim()}`)
  }
  return found.length > 0 ? found.join('\n\n') : null
}

/**
 * What every `claude -p` of kammacron's is started with, a card's step or a schedule's agent: the
 * stream it reads, the tools allowed and refused, only the MCP servers it names, and nothing from
 * the directory's `.claude/` (its hooks and apiKeyHelper would run commands here).
 */
export const claudeBaseArgs = (o: {
  maxTurns: number
  tools: { allowed: readonly string[]; denied: readonly string[] }
  mcpPath: string
  systemPrompt: string
}) => [
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  '--max-turns',
  String(o.maxTurns),
  '--allowedTools',
  o.tools.allowed.join(','),
  '--disallowedTools',
  o.tools.denied.join(','),
  '--mcp-config',
  o.mcpPath,
  '--strict-mcp-config',
  '--setting-sources',
  'user',
  '--append-system-prompt',
  o.systemPrompt,
]

const claudeArgs = async (ctx: Context, step: ClaudeStep, index: number) => {
  const { env, project, card, dir, run } = ctx
  const rules = await projectRules(dir)
  const mcp = await writeMcpConfig(env, project, dir, runTokenOf(env, run.id))
  const tools = toolLists(project, step, mcp.servers, env.dataDir)
  const model = step.model ?? project.model
  const attachmentsDir =
    ctx.runDir.attachments.length > 0 ? join(ctx.runDir.dir, 'attachments') : null
  return [
    ...claudeBaseArgs({
      maxTurns: step.max_turns ?? project.max_turns,
      tools,
      mcpPath: mcp.path,
      systemPrompt: workerRules({
        project,
        cardId: card.id,
        projectRules: rules,
        attachmentsDir,
        steps: ctx.steps,
        index,
      }),
    }),
    ...(attachmentsDir ? [`--add-dir=${attachmentsDir}`] : []),
    ...(model ? ['--model', model] : []),
  ]
}

const isCounts = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Two steps' token counts as one: numbers added (the nested ones too), anything else (a service
 * tier's name) the later step's.
 */
export const addUsage = (before: unknown, after: unknown): unknown => {
  if (typeof before === 'number' && typeof after === 'number') return before + after
  if (!isCounts(before) || !isCounts(after)) return after ?? before
  const sum: Record<string, unknown> = { ...before }
  for (const [key, value] of Object.entries(after))
    sum[key] = key in before ? addUsage(before[key], value) : value
  return sum
}

/** Adds what this Claude step spent to the run (a playbook may have more than one). */
const recordClaude = (ctx: Context, result: ClaudeResult) =>
  dual(
    updateRun(ctx.env.db, ctx.run.id, {
      num_turns: (ctx.run.num_turns ?? 0) + (result.numTurns ?? 0),
      cost_usd: (ctx.run.cost_usd ?? 0) + (result.costUsd ?? 0),
      usage: addUsage(ctx.run.usage, result.usage),
      session_id: result.sessionId,
      summary: result.summary,
      permission_denials: result.permissionDenials,
      exit_code: result.exitCode,
      error: result.error,
      error_kind: result.errorKind,
    }),
  )

/** One `claude -p` on the card: it goes on only when Claude moved the card to done. */
const claudeStep = async (ctx: Context, step: ClaudeStep, index: number): Promise<StepEnd> => {
  const { env, card } = ctx
  const full = await dual(getCard(env.db, card.id))
  const prompt = taskPrompt({
    card,
    comments: full.comments,
    attachments: ctx.runDir.attachments,
    previousRuns: (await dual(previousRuns(env.db, card.id))).filter((r) => r.id !== ctx.run.id),
    stepPrompt: step.prompt,
  })
  const handle = spawnClaude({
    bin: env.claudeBin,
    args: await claudeArgs(ctx, step, index),
    cwd: ctx.dir,
    env: ctx.childEnvironment,
    prompt,
    secrets: secretsOf(env, ctx.run.id),
    timeoutMs: ctx.staleMinutes * 60_000,
    onLine: (line) => appendFile(ctx.logFile, `${line}\n`),
    onEvent: async (event) => {
      ctx.seq.value += 1
      await dual(addRunEvent(env.db, ctx.run.id, ctx.seq.value, event))
    },
  })
  const result = await track(ctx, handle)
  ctx.run = await recordClaude(ctx, result)
  const [now] = await env.db.select().from(cards).where(eq(cards.id, card.id))
  const status = now?.status ?? 'doing'
  // cut short after it moved the card, too; but under a person's Stop, they may have moved it
  if (status === 'done' && (!result.errorKind || ctx.handle.halted !== 'user'))
    ctx.claudeDone = index < ctx.steps.length - 1
  const interrupted = await settleInterrupted(ctx, result)
  if (interrupted) return { interrupted, errorKind: result.errorKind }
  if (!result.errorKind) env.claude.told = false
  if (result.errorKind === 'max_turns') return { failed: `Claude hit max_turns before finishing` }
  if (result.errorKind)
    return { failed: `Claude ended with an error: ${result.error ?? result.errorKind}` }
  if (status === 'done') return { next: true }
  if (status === 'doing') return { failed: 'Claude ended without moving the card' }
  return { handed: true } // review, or todo with a question
}

/** A shell command in the project's directory, with the card in the environment. */
const runStep = async (ctx: Context, step: RunStep): Promise<StepEnd> => {
  const handle = spawnShell({
    command: step.command,
    cwd: ctx.dir,
    env: {
      ...ctx.childEnvironment,
      KAMMACRON_CARD_ID: String(ctx.card.id),
      KAMMACRON_CARD_TITLE: ctx.card.title,
      KAMMACRON_CARD_FILE: ctx.runDir.cardFile,
      KAMMACRON_RUN_ID: String(ctx.run.id),
      KAMMACRON_PROJECT_DIR: ctx.dir,
    },
    timeoutMs: (step.timeout_minutes ?? 15) * 60_000,
    secrets: secretsOf(ctx.env, ctx.run.id),
    onChunk: (text) =>
      appendFile(ctx.logFile, `${JSON.stringify({ type: 'step', name: step.name, text })}\n`),
  })
  const result = await track(ctx, handle)
  const printed = { output: result.output, exitCode: result.exitCode }
  if (result.stopped && !result.timedOut)
    return { interrupted: await stopRun(ctx), errorKind: 'stopped', ...printed }
  if (result.timedOut)
    return { failed: `timed out after ${String(step.timeout_minutes ?? 15)} minutes`, ...printed }
  if (result.exitCode !== 0 && !step.continue_on_error)
    return { failed: `exit ${String(result.exitCode)}`, ...printed }
  return { next: true, ...printed }
}

/** A failed step: the card to review with the step's name and what it printed last. */
const failCard = async (ctx: Context, step: PlaybookStep, reason: string, output?: string) => {
  const { env, card, run, project } = ctx
  const message = `step "${step.name}" failed: ${reason}`
  if (output?.trim())
    await dual(
      addComment(env.db, card.id, {
        author: 'claude-worker',
        run_id: run.id,
        body: `The playbook stopped at **${step.name}** (${reason}).\n\n\`\`\`\n${output.trim().slice(-3000)}\n\`\`\``,
      }),
    )
  await dual(moveCard(env.db, card.id, { status: 'review', reason: message }))
  await dual(env.notify(`#${String(card.id)} needs review`, `${project.name}: ${message}`))
  return dual(
    updateRun(env.db, run.id, {
      status: 'failed',
      ended_at: new Date(),
      error: message,
      error_kind: ctx.run.error_kind ?? 'step',
    }),
  )
}

/** All steps passed: the card is done, whoever moved it there. */
const succeed = async (ctx: Context) => {
  const { env, card, run, steps } = ctx
  const [now] = await env.db.select().from(cards).where(eq(cards.id, card.id))
  if (now?.status === 'doing') {
    await dual(
      addComment(env.db, card.id, {
        author: 'claude-worker',
        run_id: run.id,
        body: `The playbook passed: ${steps.map((s) => s.name).join(' → ')}.`,
      }),
    )
    await dual(moveCard(env.db, card.id, { status: 'done' }))
  }
  return dual(updateRun(env.db, run.id, { status: 'succeeded', ended_at: new Date() }))
}

/** A step as the run_steps table holds it. */
const stepRow = (step: PlaybookStep, position: number) => ({
  position,
  kind: step.kind,
  name: step.name,
  command: step.kind === 'run' ? step.command : null,
})

/** How a step's row says it ended. */
const stepStatus = (end: StepEnd) => {
  if ('interrupted' in end) return 'stopped'
  return 'failed' in end ? 'failed' : 'succeeded'
}

/** A person has the card now (review, or a question): the rest of the playbook waits. */
const handOver = async (ctx: Context) => {
  const [now] = await ctx.env.db.select().from(cards).where(eq(cards.id, ctx.card.id))
  const review = now?.status === 'review'
  if (review)
    await dual(
      ctx.env.notify(
        `#${String(ctx.card.id)} needs review`,
        `${ctx.project.name}: ${ctx.card.title}`,
      ),
    )
  return dual(
    updateRun(ctx.env.db, ctx.run.id, {
      status: review ? 'review' : 'succeeded',
      ended_at: new Date(),
    }),
  )
}

/** The playbook, step by step, until one stops it. */
const play = async (ctx: Context): Promise<CardOutcome> => {
  const { env, steps } = ctx
  const skipFrom = (index: number) =>
    dual(
      skipSteps(
        env.db,
        ctx.run.id,
        steps.slice(index).map((s, i) => stepRow(s, index + i)),
      ),
    )
  for (const [index, step] of steps.entries()) {
    // asked to stop between two steps, or before the first
    if (ctx.handle.halted) {
      await skipFrom(index)
      return { run: await stopRun(ctx), errorKind: 'stopped' }
    }
    const row = await dual(startStep(env.db, { run_id: ctx.run.id, ...stepRow(step, index) }))
    const end =
      step.kind === 'claude' ? await claudeStep(ctx, step, index) : await runStep(ctx, step)
    await dual(
      endStep(env.db, row.id, {
        status: stepStatus(end),
        exit_code: end.exitCode ?? null,
        output: end.output ?? null,
      }),
    )
    if ('next' in end) continue
    await skipFrom(index + 1)
    if ('interrupted' in end) return { run: end.interrupted, errorKind: end.errorKind }
    if ('failed' in end) return { run: await failCard(ctx, step, end.failed, end.output) }
    return { run: await handOver(ctx) }
  }
  return { run: await succeed(ctx) }
}

/**
 * One card, one run of the project's playbook, one row of `runs`. The directory is the project's
 * own: kammacron neither prepares nor checks it; the steps (and the project's instructions) do.
 */
export const runCard = async (
  env: WorkerEnv,
  project: Project,
  cardId: number,
): Promise<CardOutcome> => {
  const ready = await prepareCard(env, project, cardId)
  return ready.start ? ready.start() : ready
}

export const prepareCard = async (
  env: WorkerEnv,
  project: Project,
  cardId: number,
  retry = false,
) => {
  const dir = project.repo_path
  if (!dir) return { run: null, skipped: 'no directory' }
  if (!(await isDir(dir))) return { run: null, skipped: `the directory ${dir} does not exist` }
  const logDir = join(env.dataDir, 'logs', 'runs')
  await mkdir(logDir, { recursive: true, mode: 0o700 })
  const claimed = await claim(env, project, cardId, logDir, retry)
  if (!claimed) return { run: null, skipped: 'claimed by someone else' }
  return { start: () => executeCard(env, project, dir, logDir, claimed.run, claimed.card) }
}

const executeCard = async (
  env: WorkerEnv,
  project: Project,
  dir: string,
  logDir: string,
  run: Run,
  card: Card,
): Promise<CardOutcome> => {
  const chosen = playbookOf(project, card)
  if (!chosen) return { run: await noPlaybook(env, project, card, run) }
  const token = newToken()
  env.runTokens.set(token, { runId: run.id, cardId: card.id })
  const handle = openRun(env, run.id)
  try {
    const runDir = await prepareRunDir(env, run.id, card.id)
    const environment = await dual(childEnv(env))
    return await play({
      env,
      project,
      card,
      dir,
      run,
      steps: chosen.steps,
      runDir,
      childEnvironment: environment,
      head: await dual(headOf(dir, environment)),
      logFile: run.log_path ?? join(logDir, `${String(run.id)}.jsonl`),
      staleMinutes: (await dual(getSettings(env.db))).stale_minutes,
      seq: { value: 0 },
      handle,
      claudeDone: false,
    })
  } catch (error) {
    return { run: await broke(env, run, card, error) }
  } finally {
    env.handles.delete(run.id)
    env.runTokens.delete(token)
    await rm(mcpConfigPath(env, project), { force: true })
    await rm(runDirOf(env, run.id), { recursive: true, force: true })
  }
}

/**
 * kammacron's own failure under a run (an attached file gone, a full disk): the run ends as
 * failed saying why, and the card goes back counted, instead of both waiting for the stale sweep.
 */
const broke = async (env: WorkerEnv, run: Run, card: Card, error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  await dual(stopRunningSteps(env.db, [run.id]))
  await returnCard(env, card.id, true, 'its run broke')
  return dual(
    updateRun(env.db, run.id, {
      status: 'failed',
      ended_at: new Date(),
      error: `the run broke: ${message}`.slice(0, 2000),
      error_kind: 'crash',
    }),
  )
}

/** Whether the card's playbook has a Claude step. */
export const needsClaude = (project: Project, card: Card) =>
  playbookOf(project, card)?.steps.some((step) => step.kind === 'claude') ?? false

/** The card's `playbook:<name>` tag names the playbook; without one, `default`. */
const playbookOf = (project: Project, card: Card) => {
  const tag = card.tags.find((t) => t.startsWith(PLAYBOOK_TAG))
  const name = tag ? tag.slice(PLAYBOOK_TAG.length) : DEFAULT_PLAYBOOK_NAME
  const playbooks = project.playbooks.length > 0 ? project.playbooks : DEFAULT_PLAYBOOKS
  return playbooks.find((p) => p.name === name) ?? null
}

/** A tag naming a playbook the project lacks: nothing runs, a person fixes the tag. */
const noPlaybook = async (env: WorkerEnv, project: Project, card: Card, run: Run) => {
  const tag = card.tags.find((t) => t.startsWith(PLAYBOOK_TAG)) ?? ''
  const reason = `${project.name} has no playbook "${tag.slice(PLAYBOOK_TAG.length)}" (tag ${tag})`
  await dual(moveCard(env.db, card.id, { status: 'review', reason }))
  return dual(
    updateRun(env.db, run.id, {
      status: 'failed',
      ended_at: new Date(),
      error: reason,
      error_kind: 'step',
    }),
  )
}

export const isDir = async (path: string) =>
  (await stat(path).catch(() => null))?.isDirectory() ?? false
