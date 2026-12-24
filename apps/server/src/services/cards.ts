import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  getTableColumns,
  ilike,
  inArray,
  max,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { Effect } from 'effect'

import { firstRow, type Executor } from '../db'
import {
  attachments,
  cardWaitsOn,
  cards,
  comments,
  AUTOPILOT_TAG,
  PLAYBOOK_TAG,
  projects,
  runs,
  schedules,
  type CardStatus,
  type CommentAuthor,
} from '../db/schema'
import { transaction, tryDb } from '../effect/run'
import { linkAttachments } from './attachments'
import { conflict, invalid, notFound } from './errors'

export type Card = typeof cards.$inferSelect

export type CardQuery = {
  project_id?: number | undefined
  status?: CardStatus | undefined
  blocked?: boolean | undefined
  tag?: string | undefined
  /** Text looked for in the title and the body. */
  q?: string | undefined
  archived?: boolean | undefined
  /** Each card's body left empty: the board draws tiles, and a card opened is fetched whole. */
  lean?: boolean | undefined
  /** At most this many, in the list's order (by column, then place in it); all when omitted. */
  limit?: number | undefined
}

/** The cards a query asks for, in the board's order: by column, then by place in it. */
export const listCards = Effect.fn('cards.listCards')(function* (
  db: Executor,
  query: CardQuery = {},
) {
  const where: SQL[] = [eq(cards.archived, query.archived ?? false)]
  if (query.project_id !== undefined) where.push(eq(cards.project_id, query.project_id))
  if (query.status !== undefined) where.push(eq(cards.status, query.status))
  if (query.blocked) where.push(sql`exists (${blocked(db)})`)
  if (query.tag !== undefined) where.push(arrayContains(cards.tags, [query.tag]))
  if (query.q) {
    const like = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const text = or(ilike(cards.title, like), ilike(cards.body, like))
    if (text) where.push(text)
  }
  const found = db
    .select(
      query.lean ? { ...getTableColumns(cards), body: sql<string>`''` } : getTableColumns(cards),
    )
    .from(cards)
    .where(and(...where))
    .orderBy(asc(cards.status), asc(cards.position), asc(cards.id))
  const limit = query.limit
  return yield* tryDb('cards.list', () => (limit === undefined ? found : found.limit(limit)))
})

const cardRow = Effect.fn('cards.cardRow')(function* (db: Executor, id: number) {
  const [row] = yield* tryDb('cards.byId', () => db.select().from(cards).where(eq(cards.id, id)))
  if (!row) return yield* notFound('card', id)
  return row
})

/** A card with what a reader needs beside it: comments, what it waits on, its last run, files. */
export const getCard = Effect.fn('cards.getCard')(function* (db: Executor, id: number) {
  const card = yield* cardRow(db, id)
  const [cardComments, waitsOn, lastRun, files] = yield* Effect.all(
    [
      tryDb('cards.comments', () =>
        db.select().from(comments).where(eq(comments.card_id, id)).orderBy(asc(comments.id)),
      ),
      tryDb('cards.waitsOn', () =>
        db
          .select({ id: cards.id, title: cards.title, status: cards.status })
          .from(cardWaitsOn)
          .innerJoin(cards, eq(cards.id, cardWaitsOn.waits_on_id))
          .where(eq(cardWaitsOn.card_id, id))
          .orderBy(asc(cards.id)),
      ),
      tryDb('cards.lastRun', () =>
        db.select().from(runs).where(eq(runs.card_id, id)).orderBy(desc(runs.id)).limit(1),
      ),
      tryDb('cards.attachments', () =>
        db
          .select({
            id: attachments.id,
            filename: attachments.filename,
            mime: attachments.mime,
            size: attachments.size,
          })
          .from(attachments)
          .where(eq(attachments.card_id, id))
          .orderBy(asc(attachments.created_at)),
      ),
    ],
    { concurrency: 'unbounded' },
  )
  return {
    ...card,
    comments: cardComments,
    waits_on: waitsOn,
    last_run: lastRun[0] ?? null,
    attachments: files,
  }
})

/** Would `cardId` waiting on `targets` close a loop? Walks what the targets already wait on. */
const closesCycle = Effect.fn('cards.closesCycle')(function* (
  db: Executor,
  cardId: number,
  targets: readonly number[],
) {
  const seen = new Set<number>()
  let frontier = [...targets]
  while (frontier.length > 0) {
    if (frontier.includes(cardId)) return true
    for (const id of frontier) seen.add(id)
    const from = frontier
    const next = yield* tryDb('cards.waitedOnBy', () =>
      db
        .select({ id: cardWaitsOn.waits_on_id })
        .from(cardWaitsOn)
        .where(inArray(cardWaitsOn.card_id, from)),
    )
    frontier = [...new Set(next.map((r) => r.id))].filter((id) => !seen.has(id))
  }
  return false
})

const setWaitsOn = Effect.fn('cards.setWaitsOn')(function* (
  db: Executor,
  cardId: number,
  waitsOn: readonly number[],
) {
  const targets = [...new Set(waitsOn)]
  if (targets.includes(cardId))
    return yield* invalid('WAITS_ON_SELF', `card #${String(cardId)} cannot wait on itself`)
  if (targets.length > 0) {
    const found = yield* tryDb('cards.waitsOnTargets', () =>
      db.select({ id: cards.id }).from(cards).where(inArray(cards.id, targets)),
    )
    const missing = targets.filter((id) => !found.some((f) => f.id === id))
    if (missing.length > 0)
      return yield* invalid(
        'WAITS_ON_UNKNOWN',
        `no card ${missing.map((m) => `#${String(m)}`).join(', ')}`,
      )
  }
  yield* tryDb('cards.clearWaitsOn', () =>
    db.delete(cardWaitsOn).where(eq(cardWaitsOn.card_id, cardId)),
  )
  if (targets.length === 0) return
  if (yield* closesCycle(db, cardId, targets))
    return yield* invalid(
      'WAITS_ON_CYCLE',
      `card #${String(cardId)} waiting on ${targets.join(', ')} closes a loop`,
    )
  yield* tryDb('cards.insertWaitsOn', () =>
    db.insert(cardWaitsOn).values(targets.map((waits_on_id) => ({ card_id: cardId, waits_on_id }))),
  )
})

/** The next position at the end of a column. */
const endOf = Effect.fn('cards.endOf')(function* (
  db: Executor,
  projectId: number,
  status: CardStatus,
) {
  const [row] = yield* tryDb('cards.endOf', () =>
    db
      .select({ top: max(cards.position) })
      .from(cards)
      .where(and(eq(cards.project_id, projectId), eq(cards.status, status))),
  )
  return (row?.top ?? 0) + 1
})

export type NewCard = {
  /** A name for this card inside the batch, so another card of it can wait on it. */
  ref?: string | undefined
  project_id: number
  title: string
  body?: string | undefined
  tags?: string[] | undefined
  human?: boolean | undefined
  priority?: number | undefined
  /** Card ids, or `ref`s of cards earlier or later in the same batch. */
  waits_on?: (number | string)[] | undefined
}

/** What a new card's `waits_on` names, as ids: an id as it is, a `ref` as the card it named. */
const idsOf = Effect.fn('cards.idsOf')(function* (
  refs: ReadonlyMap<string, number>,
  waitsOn: readonly (number | string)[],
) {
  const ids: number[] = []
  for (const w of waitsOn) {
    const id = typeof w === 'number' ? w : refs.get(w)
    if (id === undefined)
      return yield* invalid('UNKNOWN_REF', `ref "${String(w)}" is not in this batch`)
    ids.push(id)
  }
  return ids
})

/** Creates the cards in one transaction; `waits_on` may name cards of the same batch by `ref`. */
export const createCards = Effect.fn('cards.createCards')(
  (db: Executor, input: readonly NewCard[]) =>
    transaction(db, 'cards.createCards', (tx) =>
      Effect.gen(function* () {
        const refs = new Map<string, number>()
        for (const c of input) {
          if (c.ref === undefined) continue
          if (refs.has(c.ref))
            return yield* invalid('DUPLICATE_REF', `ref "${c.ref}" is used twice`)
          refs.set(c.ref, -1)
        }
        const created: Card[] = []
        for (const c of input) {
          const [project] = yield* tryDb('cards.projectOf', () =>
            tx
              .select({ id: projects.id, tag: projects.creation_tag })
              .from(projects)
              .where(eq(projects.id, c.project_id)),
          )
          if (!project) return yield* notFound('project', c.project_id)
          const position = yield* endOf(tx, c.project_id, 'todo')
          const row = firstRow(
            yield* tryDb('cards.insert', () =>
              tx
                .insert(cards)
                .values({
                  project_id: c.project_id,
                  title: c.title,
                  body: c.body ?? '',
                  tags: project.tag
                    ? [...new Set([...(c.tags ?? []), project.tag])]
                    : (c.tags ?? []),
                  human: c.human ?? false,
                  priority: c.priority ?? 0,
                  position,
                })
                .returning(),
            ),
          )
          created.push(row)
          yield* linkAttachments(tx, row.id, row.body)
          if (c.ref !== undefined) refs.set(c.ref, row.id)
        }
        for (const [i, c] of input.entries()) {
          const card = created[i]
          if (!card || !c.waits_on?.length) continue
          yield* setWaitsOn(tx, card.id, yield* idsOf(refs, c.waits_on))
        }
        return created
      }),
    ),
)

export type CardPatch = {
  title?: string | undefined
  body?: string | undefined
  tags?: string[] | undefined
  human?: boolean | undefined
  priority?: number | undefined
  waits_on?: number[] | undefined
}

export const updateCard = Effect.fn('cards.updateCard')(
  (db: Executor, id: number, patch: CardPatch) =>
    transaction(db, 'cards.updateCard', (tx) =>
      Effect.gen(function* () {
        yield* cardRow(tx, id)
        const { waits_on, ...fields } = patch
        const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
        if (Object.keys(set).length > 0)
          yield* tryDb('cards.update', () => tx.update(cards).set(set).where(eq(cards.id, id)))
        if (waits_on !== undefined) yield* setWaitsOn(tx, id, waits_on)
        if (patch.body !== undefined) yield* linkAttachments(tx, id, patch.body)
        return yield* cardRow(tx, id)
      }),
    ),
)

export type Move = {
  status: CardStatus
  /** Required when moving to `review`: what the person deciding needs to know. */
  reason?: string | undefined
  /** Where in the column; the end when omitted. */
  position?: number | undefined
}

/** Cards of one column closer than this are spread out again. */
const MIN_GAP = 1e-6

/**
 * A card dropped between two others takes the middle of their positions, and the middle of a
 * middle runs out of digits after some fifty drops into one gap. When two cards of the column
 * have come this close, the column is numbered 1, 2, 3… in the order it has.
 */
const spreadColumn = Effect.fn('cards.spreadColumn')(function* (
  db: Executor,
  projectId: number,
  status: CardStatus,
) {
  const column = yield* tryDb('cards.column', () =>
    db
      .select({ id: cards.id, position: cards.position })
      .from(cards)
      .where(and(eq(cards.project_id, projectId), eq(cards.status, status)))
      .orderBy(asc(cards.position), asc(cards.id)),
  )
  const crowded = column.some((card, i) => {
    const prev = column[i - 1]
    return prev !== undefined && card.position - prev.position < MIN_GAP
  })
  if (!crowded) return false
  for (const [i, card] of column.entries())
    if (card.position !== i + 1)
      yield* tryDb('cards.renumber', () =>
        db
          .update(cards)
          .set({ position: i + 1 })
          .where(eq(cards.id, card.id)),
      )
  return true
})

// Only explicit owner moves can dispatch jobs. A tool or job cannot recursively trigger one.
const wakeOnMove = Effect.fn('cards.wakeOnMove')(function* (db: Executor, card: Card) {
  if (card.status !== 'doing' && card.status !== 'review') return
  const [project] = yield* tryDb('cards.projectRules', () =>
    db.select().from(projects).where(eq(projects.id, card.project_id)),
  )
  const id = card.status === 'doing' ? project?.doing_schedule : project?.review_schedule
  if (!id) return
  yield* tryDb('cards.wakeSchedule', () =>
    db
      .update(schedules)
      .set({ next_run_at: new Date() })
      .where(
        and(
          eq(schedules.id, id),
          eq(schedules.project_id, card.project_id),
          eq(schedules.enabled, true),
        ),
      ),
  )
})

export const moveCard = Effect.fn('cards.moveCard')(
  (db: Executor, id: number, move: Move, ownerMove?: boolean) =>
    transaction(db, 'cards.moveCard', (tx) =>
      Effect.gen(function* () {
        const card = yield* cardRow(tx, id)
        const reason = move.reason?.trim() ?? ''
        if (move.status === 'review' && !reason)
          return yield* invalid('REASON_REQUIRED', 'moving a card to review needs a reason')
        const position =
          move.position ??
          (card.status === move.status
            ? card.position
            : yield* endOf(tx, card.project_id, move.status))
        const moved = firstRow(
          yield* tryDb('cards.move', () =>
            tx
              .update(cards)
              .set({
                status: move.status,
                position,
                review_reason: move.status === 'review' ? reason : null,
                ...(move.status === 'doing' ? {} : { claimed_by_run: null }),
                // the retention clock: from when it reached done, not from its last edit
                done_at:
                  move.status !== 'done'
                    ? null
                    : card.status === 'done'
                      ? card.done_at
                      : new Date(),
              })
              .where(eq(cards.id, id))
              .returning(),
          ),
        )
        if (ownerMove && move.status !== card.status) yield* wakeOnMove(tx, moved)
        // only a card placed by hand can crowd a column: the end of a column is a whole step away
        if (move.position !== undefined && (yield* spreadColumn(tx, card.project_id, move.status)))
          return yield* cardRow(tx, id)
        return moved
      }),
    ),
)

export const archiveCard = Effect.fn('cards.archiveCard')(function* (
  db: Executor,
  id: number,
  /** Out of the archive again when false; into it when omitted. */
  into?: boolean,
) {
  const archived = into ?? true
  yield* cardRow(db, id)
  return firstRow(
    yield* tryDb('cards.archive', () =>
      db
        .update(cards)
        .set({ archived, archived_at: archived ? new Date() : null })
        .where(eq(cards.id, id))
        .returning(),
    ),
  )
})

export const addComment = Effect.fn('cards.addComment')(function* (
  db: Executor,
  cardId: number,
  input: { author: CommentAuthor; body: string; run_id?: number | null | undefined },
) {
  if (!input.body.trim()) return yield* invalid('EMPTY_COMMENT', 'a comment needs a body')
  yield* cardRow(db, cardId)
  yield* linkAttachments(db, cardId, input.body)
  return firstRow(
    yield* tryDb('cards.insertComment', () =>
      db
        .insert(comments)
        .values({
          card_id: cardId,
          author: input.author,
          body: input.body,
          run_id: input.run_id ?? null,
        })
        .returning(),
    ),
  )
})

/** "Send back": a review card returns to `todo` with the comment the worker will read next run. */
export const sendBack = Effect.fn('cards.sendBack')((db: Executor, id: number, comment: string) =>
  transaction(db, 'cards.sendBack', (tx) =>
    Effect.gen(function* () {
      const card = yield* cardRow(tx, id)
      if (card.status !== 'review')
        return yield* invalid('NOT_IN_REVIEW', `card #${String(id)} is ${card.status}, not review`)
      yield* addComment(tx, id, { author: 'user', body: comment })
      return yield* moveCard(tx, id, { status: 'todo' })
    }),
  ),
)

/** Some card this one waits on is not done yet. */
const blocked = (db: Executor) =>
  db
    .select({ one: sql`1` })
    .from(cardWaitsOn)
    .innerJoin(sql`${cards} as w`, sql`w.id = ${cardWaitsOn.waits_on_id}`)
    .where(and(eq(cardWaitsOn.card_id, cards.id), sql`w.status <> 'done'`))

/** A card open to agents now: `todo`, not archived, not a person's, nothing it waits on open. */
const openToAgents = (db: Executor, projectId: number) =>
  and(
    eq(cards.project_id, projectId),
    eq(cards.status, 'todo'),
    eq(cards.archived, false),
    eq(cards.human, false),
    notExists(blocked(db)),
  )

const BEST_FIRST = [desc(cards.priority), asc(cards.created_at), asc(cards.id)]

/**
 * What the worker may take, best first: tagged `auto-pilot` (or naming a playbook), open to
 * agents, in a project with a directory and the worker on.
 */
export const pickableCards = Effect.fn('cards.pickableCards')(function* (
  db: Executor,
  projectId: number,
  /** At most this many; one when omitted. */
  limit?: number,
  id?: number,
) {
  const rows = yield* tryDb('cards.pickable', () =>
    db
      .select({ card: cards })
      .from(cards)
      .innerJoin(projects, eq(projects.id, cards.project_id))
      .where(
        and(
          openToAgents(db, projectId),
          id === undefined ? undefined : eq(cards.id, id),
          // tagged auto-pilot, or naming a playbook (which may have no agent step at all)
          or(
            arrayContains(cards.tags, [AUTOPILOT_TAG]),
            sql`exists (select 1 from unnest(${cards.tags}) as tag where tag like ${`${PLAYBOOK_TAG}%`})`,
          ),
          eq(projects.worker_enabled, true),
          sql`${projects.repo_path} is not null`,
        ),
      )
      .orderBy(...BEST_FIRST)
      .limit(limit ?? 1),
  )
  return rows.map((r) => r.card)
})

/** The `auto-pilot` cards an agent schedule may take, best first, whether the worker is on or not. */
export const autopilotCards = Effect.fn('cards.autopilotCards')(
  // at most `limit`; 20 when omitted
  (db: Executor, projectId: number, limit?: number) =>
    tryDb('cards.autopilot', () =>
      db
        .select()
        .from(cards)
        .where(and(openToAgents(db, projectId), arrayContains(cards.tags, [AUTOPILOT_TAG])))
        .orderBy(...BEST_FIRST)
        .limit(limit ?? 20),
    ),
)

/** Takes a `todo` card for a run: one statement, so of two claimers exactly one wins. */
export const claimCard = Effect.fn('cards.claimCard')(function* (
  db: Executor,
  id: number,
  runId: number,
) {
  const [row] = yield* tryDb('cards.claim', () =>
    db
      .update(cards)
      .set({ status: 'doing', claimed_by_run: runId })
      .where(and(eq(cards.id, id), eq(cards.status, 'todo')))
      .returning(),
  )
  return row ?? null
})

/** The owner put this card in doing for this run's schedule (`rule set doing`), and no run has it. */
const placedForRun = Effect.fn('cards.placedForRun')(function* (
  db: Executor,
  card: Card,
  runId: number,
) {
  if (card.status !== 'doing' || card.claimed_by_run !== null) return false
  const [rule] = yield* tryDb('cards.doingRule', () =>
    db
      .select({ id: projects.id })
      .from(projects)
      .innerJoin(runs, eq(runs.schedule_id, projects.doing_schedule))
      .where(and(eq(projects.id, card.project_id), eq(runs.id, runId))),
  )
  return rule !== undefined
})

/** Why an agent schedule's run may not take this card; null when it may. */
const closedToAgents = Effect.fn('cards.closedToAgents')(function* (db: Executor, card: Card) {
  if (card.archived) return 'is archived'
  if (card.human) return "is a person's"
  if (!card.tags.includes(AUTOPILOT_TAG)) return `is not tagged "${AUTOPILOT_TAG}"`
  const [waiting] = yield* tryDb('cards.stillWaiting', () =>
    db
      .select({ id: cards.id })
      .from(cards)
      .where(and(eq(cards.id, card.id), sql`exists (${blocked(db)})`)),
  )
  return waiting ? 'waits on a card that is not done' : null
})

/**
 * A tool takes a card: from todo to doing, for one taker. The row is locked before it is read, so
 * of two takers the second waits, then finds the card taken. `runId` is an agent schedule's run,
 * which may take only what is open to agents; null is an MCP client a person works with.
 */
export const takeCard = Effect.fn('cards.takeCard')(
  (db: Executor, id: number, position: number | undefined, runId: number | null) =>
    transaction(db, 'cards.takeCard', (tx) =>
      Effect.gen(function* () {
        const [card] = yield* tryDb('cards.lock', () =>
          tx.select().from(cards).where(eq(cards.id, id)).for('update'),
        )
        if (!card) return yield* notFound('card', id)
        // asked again by the run that has it
        if (runId !== null && card.status === 'doing' && card.claimed_by_run === runId) return card
        if (card.status !== 'todo' && !(runId !== null && (yield* placedForRun(tx, card, runId)))) {
          const holder =
            card.claimed_by_run === null ? '' : ` (run ${String(card.claimed_by_run)} has it)`
          return yield* conflict(
            'CARD_NOT_IN_TODO',
            `card #${String(id)} is in ${card.status}${holder}; only a card in todo can be taken. Leave it and pick another`,
          )
        }
        const closed = runId === null ? null : yield* closedToAgents(tx, card)
        if (closed)
          return yield* invalid('NOT_OPEN_TO_AGENTS', `card #${String(id)} ${closed}; pick another`)
        const moved = yield* moveCard(tx, id, { status: 'doing', position })
        if (runId === null) return moved
        return firstRow(
          yield* tryDb('cards.claimForRun', () =>
            tx.update(cards).set({ claimed_by_run: runId }).where(eq(cards.id, id)).returning(),
          ),
        )
      }),
    ),
)
