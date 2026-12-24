import { Effect } from 'effect'
import { CARD_STATUSES, AUTOPILOT_TAG } from '../db/schema'
import { choice, numberOf, projectOf, type Context } from './context'

import { print, table, clean } from './output'

const owner = (name: string, tags: string[]) => {
  const human = choice(name, ['human', 'auto-pilot'] as const) === 'human'
  const rest = tags.filter((t) => t !== AUTOPILOT_TAG)
  return { human, tags: human ? rest : [...rest, AUTOPILOT_TAG] }
}

const add = Effect.fn('cards.add')(function* (ctx: Context) {
  const {
    values: v,
    request,
    args: [title = ''],
  } = ctx
  const { id } = yield* projectOf(ctx)
  const tags = v.tag ?? []
  const input = {
    title,
    project_id: id,
    body: v.body ?? '',
    priority: numberOf(v.priority ?? '0', -2147483648),
    ...(v.owner ? owner(v.owner, tags) : { tags }),
  }
  if (v['dry-run']) {
    print(v, input)
    return
  }
  const [card] = yield* request('post', 'cards/batch', {
    body: { cards: [input] },
    ...(v['request-key'] ? { requestKey: v['request-key'] } : {}),
  })
  if (!card) throw new Error('No card returned')
  print(v, card, clean('#' + String(card.id) + ' ' + title), card.id)
})

export const loadBoard = Effect.fn('cards.loadBoard')(function* (ctx: Context) {
  const p = yield* projectOf(ctx)
  const { values: v } = ctx
  const rows = yield* ctx.request('get', 'cards', {
    query: {
      project_id: p.id,
      lean: true,
      blocked: !!v.blocked,
      archived: !!v.archived,
      ...(v.status ? { status: choice(v.status, CARD_STATUSES) } : {}),
      ...(v.tag?.[0] ? { tag: v.tag[0] } : {}),
    },
  })
  return {
    project: p.slug,
    cards: rows.filter((c) => v.tag?.every((t) => c.tags.includes(t)) ?? true),
  }
})
export type Board = Effect.Success<ReturnType<typeof loadBoard>>
export const renderBoard = (board: Board) => {
  const lines = [board.project]
  for (const status of CARD_STATUSES) {
    const items = board.cards.filter((c) => c.status === status)
    lines.push(
      '',
      status.toUpperCase() + ' (' + String(items.length) + ')',
      ...items.map(
        (c) => '  #' + String(c.id) + ' ' + clean(c.title) + '  ' + clean(c.tags.join(' ')),
      ),
    )
  }
  return lines.join('\n')
}

const update = Effect.fn('cards.update')(function* (ctx: Context, id: number) {
  const {
    request,
    key,
    values: v,
    args: [, second = ''],
  } = ctx
  const path = 'cards/:id'
  const card = yield* request('get', path, { id })
  if (key === 'card show') return card
  if (key === 'card assign')
    return yield* request('patch', path, { id, body: owner(second, card.tags) })
  if (key === 'card tag')
    return yield* request('patch', path, {
      id,
      body: { tags: [...new Set([...card.tags, second])] },
    })
  const other = numberOf(v.by)
  const waits = card.waits_on.map((c) => c.id).filter((n) => n !== other)
  if (key === 'card block') waits.push(other)
  return yield* request('patch', path, { id, body: { waits_on: waits } })
})
const change = Effect.fn('cards.change')(function* (ctx: Context, id: number) {
  const {
    request,
    key,
    values: v,
    args: [, second = ''],
  } = ctx
  switch (key) {
    case 'card comment':
      return yield* request('post', 'cards/:id/comments', {
        id,
        body: { body: second },
        ...(v['request-key'] ? { requestKey: v['request-key'] } : {}),
      })
    case 'card done':
    case 'card move':
      return yield* request('post', 'cards/:id/move', {
        id,
        body: {
          status: key === 'card done' ? 'done' : choice(second, CARD_STATUSES),
          ...(v.reason ? { reason: v.reason } : {}),
        },
      })
    case 'card send-back':
      return yield* request('post', 'cards/:id/send-back', { id, body: { comment: second } })
    case 'card archive':
      return yield* request('post', 'cards/:id/archive', { id })
    case 'card approve':
      return yield* request('post', 'cards/:id/approve', { id })
    default:
      return yield* update(ctx, id)
  }
})

export const cards = Effect.fn('cards.cards')(function* (ctx: Context) {
  const { key, values: v } = ctx
  if (key === 'card add') return yield* add(ctx)
  if (key === 'card list' || key === 'board') {
    const b = yield* loadBoard(ctx)
    const rows = b.cards
    const list = table([
      ['ID', 'STATUS', 'PRIORITY', 'TITLE', 'TAGS'],
      ...rows.map((c) => [c.id, c.status, c.priority, c.title, c.tags.join(',')]),
    ])
    print(
      v,
      key === 'board' ? b : rows,
      key === 'board' ? renderBoard(b) : list,
      rows.map((c) => c.id).join('\n'),
    )
    return
  }
  const id = numberOf(ctx.args[0])
  const result = yield* change(ctx, id)
  print(v, result, key === 'card show' ? undefined : 'Updated #' + String(id), id)
})
