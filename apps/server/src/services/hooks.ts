import { createHmac } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import type { AppContext } from '../context'
import type { Executor } from '../db'
import { cards, projects, hookLinks, webhooks, type HOOK_TYPES } from '../db/schema'
import { transaction, tryCall, tryDb, tryParse } from '../effect/run'
import { sameSecret } from '../secrets'
import { createCards, moveCard } from './cards'
import { conflict, invalid, notFound } from './errors'
import { getProject } from './projects'

type Provider = (typeof HOOK_TYPES)[number]
const secret = (ctx: AppContext, id: number, generation: string) =>
  createHmac('sha256', ctx.secrets.hook_key)
    .update('webhook/' + String(id) + '/' + generation)
    .digest('base64url')

export const configureHook = Effect.fn('hooks.configureHook')(function* (
  ctx: AppContext,
  id: number,
  provider: Provider | null,
) {
  yield* getProject(ctx.db, id)
  if (!provider) {
    yield* tryDb('hooks.removeWebhook', () =>
      ctx.db.delete(webhooks).where(eq(webhooks.project_id, id)),
    )
    return { enabled: false as const }
  }
  const generation = crypto.randomUUID()
  yield* tryDb('hooks.setWebhook', () =>
    ctx.db
      .insert(webhooks)
      .values({ project_id: id, provider, generation })
      .onConflictDoUpdate({ target: webhooks.project_id, set: { generation, provider } }),
  )
  return {
    enabled: true as const,
    path: '/hooks/' + String(id),
    provider,
    secret: secret(ctx, id, generation),
  }
})

export const linkMerge = Effect.fn('hooks.linkMerge')(function* (
  db: Executor,
  id: number,
  url: string,
) {
  const [card] = yield* tryDb('hooks.cardToLink', () =>
    db.select().from(cards).where(eq(cards.id, id)),
  )
  if (!card) return yield* notFound('card', id)
  if (!/^https:\/\/[^?#\s]+\/(?:pull|merge_requests)\/\d+$/.test(url))
    return yield* invalid('BAD_LINK', 'Use the full pull request or merge request URL')
  yield* tryDb('hooks.linkMerge', () =>
    db
      .insert(hookLinks)
      .values({ project_id: card.project_id, external_key: 'merge:' + url, card_id: id })
      .onConflictDoUpdate({
        target: [hookLinks.project_id, hookLinks.external_key],
        set: { card_id: id },
      }),
  )
  return { card_id: id, url }
})

const verified = (provider: Provider, key: string, raw: string, h: Headers) => {
  if (provider === 'github') {
    const mac = createHmac('sha256', key).update(raw).digest('hex')
    return sameSecret('sha256=' + mac, h.get('x-hub-signature-256') ?? '')
  }
  if (provider === 'gitlab') return sameSecret(key, h.get('x-gitlab-token') ?? '')
  return sameSecret('Bearer ' + key, h.get('authorization') ?? '')
}
type Event =
  { kind: 'merge'; url: string } | { kind: 'card'; title: string; body: string; key: string }
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const parseEvent = Effect.fn('hooks.parseEvent')(function* (
  provider: Provider,
  raw: string,
  headers: Headers,
) {
  const v = record(yield* tryParse('the webhook body', () => JSON.parse(raw) as unknown))
  if (provider === 'generic') return yield* genericCard(v, headers)
  const github = provider === 'github'
  const item = record(github ? (v['issue'] ?? v['pull_request']) : v['object_attributes'])
  const url = str(item[github ? 'html_url' : 'url'])
  if (!url.startsWith('https://') || url.length > 2000) return null
  const action = github ? v['action'] : item['action']
  if (
    github
      ? item['merged'] === true && action === 'closed'
      : v['object_kind'] === 'merge_request' && action === 'merge'
  )
    return { kind: 'merge', url } satisfies Event
  if (
    !(github
      ? v['issue'] && action === 'opened'
      : v['object_kind'] === 'issue' && action === 'open')
  )
    return null
  return {
    kind: 'card',
    key: 'issue:' + url,
    title: str(item['title']).slice(0, 300),
    body: url + '\n\n' + str(item[github ? 'body' : 'description']).slice(0, 16000),
  } satisfies Event
})
const complete = Effect.fn('hooks.complete')(function* (db: Executor, id: number, url: string) {
  const [link] = yield* tryDb('hooks.lockLink', () =>
    db
      .select()
      .from(hookLinks)
      .where(and(eq(hookLinks.project_id, id), eq(hookLinks.external_key, 'merge:' + url)))
      .for('update'),
  )
  if (!link?.card_id) return { ignored: true }
  const linked = link.card_id
  const [card] = yield* tryDb('hooks.lockCard', () =>
    db
      .select()
      .from(cards)
      .where(and(eq(cards.project_id, id), eq(cards.id, linked)))
      .for('update'),
  )
  if (
    !card ||
    card.archived ||
    card.claimed_by_run !== null ||
    card.status === 'review' ||
    card.status === 'done'
  )
    return { ignored: true }
  yield* moveCard(db, card.id, { status: 'done' })
  yield* tryDb('hooks.unlink', () =>
    db
      .delete(hookLinks)
      .where(and(eq(hookLinks.project_id, id), eq(hookLinks.external_key, link.external_key))),
  )
  return { card_id: card.id }
})

const deliver = Effect.fn('hooks.deliver')(function* (db: Executor, id: number, event: Event) {
  if (event.kind === 'merge') return yield* complete(db, id, event.url)
  if (!event.title.trim() || event.title.length > 300 || event.body.length > 20000)
    return yield* invalid('BAD_EVENT', 'Supply a title up to 300 characters and a body up to 20000')
  const [prior] = yield* tryDb('hooks.priorLink', () =>
    db
      .select()
      .from(hookLinks)
      .where(and(eq(hookLinks.project_id, id), eq(hookLinks.external_key, event.key))),
  )
  if (prior) return { card_id: prior.card_id, duplicate: true }
  const [card] = yield* createCards(db, [
    { project_id: id, title: event.title, body: event.body, human: true },
  ])
  if (!card) return yield* conflict('NO_CARD', 'No card created')
  yield* tryDb('hooks.insertLink', () =>
    db.insert(hookLinks).values({ project_id: id, external_key: event.key, card_id: card.id }),
  )
  return { card_id: card.id }
})

export const receive = Effect.fn('hooks.receive')(function* (
  ctx: AppContext,
  id: number,
  req: Request,
) {
  const raw = yield* tryCall('reading the webhook body', () => req.text())
  if (raw.length > 1024 * 1024) return new Response(null, { status: 413 })
  const [row] = yield* tryDb('hooks.webhook', () =>
    ctx.db.select().from(webhooks).where(eq(webhooks.project_id, id)),
  )
  if (!row || !verified(row.provider, secret(ctx, id, row.generation), raw, req.headers))
    return new Response(null, { status: 401 })
  // a body that is not JSON, or a generic one without its key
  const event = yield* parseEvent(row.provider, raw, req.headers).pipe(
    Effect.orElseSucceed(
      () => new Response('Invalid webhook body or missing idempotency key', { status: 400 }),
    ),
  )
  if (event instanceof Response) return event
  if (!event) return { ignored: true }
  return yield* transaction(ctx.db, 'hooks.receive', (tx) =>
    Effect.gen(function* () {
      const [p] = yield* tryDb('hooks.lockProject', () =>
        tx.select().from(projects).where(eq(projects.id, id)).for('update'),
      )
      if (!p || p.archived) return { ignored: true }
      return yield* deliver(tx, id, event)
    }),
  )
})

const genericCard = Effect.fn('hooks.genericCard')(function* (
  v: Record<string, unknown>,
  headers: Headers,
) {
  const key = headers.get('idempotency-key')
  if (!key || key.length > 200)
    return yield* invalid('BAD_EVENT', 'Supply an Idempotency-Key up to 200 characters')
  return {
    kind: 'card',
    key: 'generic:' + key,
    title: str(v['title']),
    body: str(v['body']),
  } satisfies Event
})
