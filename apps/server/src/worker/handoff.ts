import { tryDb, transaction } from '../effect/run'
import { Effect } from 'effect'
import { and, desc, eq } from 'drizzle-orm'

import type { Executor } from '../db'
import { cards, runEvents, type Agent } from '../db/schema'
import { addComment, moveCard } from '../services/cards'
import type { WorkerEnv } from './env'
import { gitIn } from './git'

/** How many lines of each git list, and how much of the last thing the agent said, a note keeps. */
const NOTE_LINES = 20
const LAST_WORDS = 600

const NAMES: Record<Agent, string> = { claude: 'Claude', codex: 'Codex' }

/** A git list cut to its first lines, saying how many more there were. */
const listed = (text: string) => {
  const lines = text.trim().split('\n').filter(Boolean)
  if (lines.length === 0) return null
  const more = lines.length - NOTE_LINES
  return [...lines.slice(0, NOTE_LINES), ...(more > 0 ? [`… and ${String(more)} more`] : [])]
}

const block = (title: string, lines: string[] | null) =>
  lines ? [`${title}:`, '```text', ...lines, '```'] : []

/** The commit checked out in the directory when a run begins; null outside a repository or before its first. */
export const headOf = Effect.fn('handoff.headOf')(function* (
  dir: string,
  env: Record<string, string>,
) {
  const r = yield* gitIn(dir, env).run('rev-parse', '--verify', '-q', 'HEAD')
  return r.code === 0 ? r.stdout.trim() : null
})

/** What git says of the directory: commits made since the run began, and what is not committed. */
const gitState = Effect.fn('handoff.gitState')(function* (
  dir: string,
  began: string | null,
  env: Record<string, string>,
) {
  const git = gitIn(dir, env)
  const status = yield* git.run('status', '--short')
  if (status.code !== 0) return [] // not a repository: nothing to say
  const log = yield* git.run('log', '--oneline', ...(began ? [`${began}..HEAD`] : []))
  const commits = log.code === 0 ? listed(log.stdout) : null
  const open = listed(status.stdout)
  if (!commits && !open) return ['The directory has no change from this run.']
  return [...block('Commits since it began', commits), ...block('Not committed', open)]
})

/** The last thing the agent said in this run, from its events. */
const lastWords = Effect.fn('handoff.lastWords')(function* (env: WorkerEnv, runId: number) {
  const [event] = yield* tryDb('handoff.lastWords', () =>
    env.db
      .select({ summary: runEvents.summary })
      .from(runEvents)
      .where(and(eq(runEvents.run_id, runId), eq(runEvents.type, 'assistant')))
      .orderBy(desc(runEvents.seq))
      .limit(1),
  )
  const text = event?.summary.trim() ?? ''
  return text.length > LAST_WORDS ? `${text.slice(0, LAST_WORDS)}…` : text
})

/**
 * A run ended before its work did (the agent's usage limit): the note left on its card, so the
 * next run, by the same agent or another, goes on from there. kammacron commits nothing: the work
 * stays in the directory as the agent left it, and the note says what that is.
 */
export const handoverNote = Effect.fn('handoff.handoverNote')(function* (
  env: WorkerEnv,
  input: {
    runId: number
    agent: Agent
    why: string
    dir: string
    /** HEAD when the run began (headOf). */
    began: string | null
    childEnv: Record<string, string>
  },
) {
  const said = yield* lastWords(env, input.runId)
  return [
    `**Handover:** ${NAMES[input.agent]} stopped before it finished (${input.why}). What it did so far is in the project directory as it left it.`,
    '',
    ...(yield* gitState(input.dir, input.began, input.childEnv)),
    ...(said ? ['', `Its last words: ${said.replace(/\s*\n\s*/g, ' ')}`] : []),
    '',
    'The next run goes on from here: look at what is already in the directory before starting over.',
  ].join('\n')
})

/**
 * The cards a stopped run still holds in doing: the note on each, and each back to todo for the
 * next run. Not counted against the card: the agent's limit is not the card's fault.
 */
export const handBack = Effect.fn('handoff.handBack')(function* (
  env: WorkerEnv,
  runId: number,
  note: ReturnType<typeof handoverNote>,
  cardIds?: readonly number[],
) {
  const held = yield* tryDb('handoff.handBack', () =>
    env.db
      .select({ id: cards.id })
      .from(cards)
      .where(and(eq(cards.claimed_by_run, runId), eq(cards.status, 'doing'))),
  )
  const ids = held.map((c) => c.id).filter((id) => !cardIds || cardIds.includes(id))
  if (ids.length === 0) return []
  const body = yield* note
  yield* releaseRunClaims(env.db, runId, body, ids)
  return ids
})

/** Lock and recheck ownership after any slow handover work. */
export const releaseRunClaims = Effect.fn('handoff.releaseRunClaims')(function* (
  db: Executor,
  runId: number,
  body?: string,
  ids?: readonly number[],
) {
  return yield* transaction(db, 'handoff.releaseRunClaims', (tx) =>
    Effect.gen(function* () {
      const held = yield* tryDb('handoff.releaseRunClaims', () =>
        tx
          .select({ id: cards.id })
          .from(cards)
          .where(and(eq(cards.claimed_by_run, runId), eq(cards.status, 'doing')))
          .for('update'),
      )
      for (const { id } of held) {
        if (ids && !ids.includes(id)) continue
        if (body) yield* addComment(tx, id, { author: 'claude-worker', body, run_id: runId })
        yield* moveCard(tx, id, { status: 'todo' })
      }
    }),
  )
})
