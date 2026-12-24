import { createHmac } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { AppContext } from '../context'
import type { Executor } from '../db'
import { cards, projects, hookLinks, webhooks, type HOOK_TYPES } from '../db/schema'
import { sameSecret } from '../secrets'
import { createCards, moveCard } from './cards'
import { conflict, invalid, notFound } from './errors'
import { getProject } from './projects'
import { dual } from '../effect/bridge'

type Provider = (typeof HOOK_TYPES)[number]
const secret = (ctx: AppContext, id: number, generation: string) =>
  createHmac('sha256', ctx.secrets.hook_key)
    .update('webhook/' + String(id) + '/' + generation)
    .digest('base64url')

export const configureHook = async (ctx: AppContext, id: number, provider: Provider | null) => {
  await dual(getProject(ctx.db, id))
  if (!provider) {
    await ctx.db.delete(webhooks).where(eq(webhooks.project_id, id))
    return { enabled: false as const }
  }
  const generation = crypto.randomUUID()
  await ctx.db
    .insert(webhooks)
    .values({ project_id: id, provider, generation })
    .onConflictDoUpdate({ target: webhooks.project_id, set: { generation, provider } })
  return {
    enabled: true as const,
    path: '/hooks/' + String(id),
    provider,
    secret: secret(ctx, id, generation),
  }
}

export const linkMerge = async (db: Executor, id: number, url: string) => {
  const [card] = await db.select().from(cards).where(eq(cards.id, id))
  if (!card) throw notFound('card', id)
  if (!/^https:\/\/[^?#\s]+\/(?:pull|merge_requests)\/\d+$/.test(url))
    throw invalid('BAD_LINK', 'Use the full pull request or merge request URL')
  await db
    .insert(hookLinks)
    .values({ project_id: card.project_id, external_key: 'merge:' + url, card_id: id })
    .onConflictDoUpdate({
      target: [hookLinks.project_id, hookLinks.external_key],
      set: { card_id: id },
    })
  return { card_id: id, url }
}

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
const parseEvent = (provider: Provider, raw: string, headers: Headers): Event | null => {
  const v = record(JSON.parse(raw))
  if (provider === 'generic') return genericCard(v, headers)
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
    return { kind: 'merge', url }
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
  }
}
const complete = async (db: Executor, id: number, url: string) => {
  const [link] = await db
    .select()
    .from(hookLinks)
    .where(and(eq(hookLinks.project_id, id), eq(hookLinks.external_key, 'merge:' + url)))
    .for('update')
  if (!link?.card_id) return { ignored: true }
  const [card] = await db
    .select()
    .from(cards)
    .where(and(eq(cards.project_id, id), eq(cards.id, link.card_id)))
    .for('update')
  if (
    !card ||
    card.archived ||
    card.claimed_by_run !== null ||
    card.status === 'review' ||
    card.status === 'done'
  )
    return { ignored: true }
  await dual(moveCard(db, card.id, { status: 'done' }))
  await db
    .delete(hookLinks)
    .where(and(eq(hookLinks.project_id, id), eq(hookLinks.external_key, link.external_key)))
  return { card_id: card.id }
}

const deliver = async (db: Executor, id: number, event: Event) => {
  if (event.kind === 'merge') return complete(db, id, event.url)
  if (!event.title.trim() || event.title.length > 300 || event.body.length > 20000)
    throw invalid('BAD_EVENT', 'Supply a title up to 300 characters and a body up to 20000')
  const [prior] = await db
    .select()
    .from(hookLinks)
    .where(and(eq(hookLinks.project_id, id), eq(hookLinks.external_key, event.key)))
  if (prior) return { card_id: prior.card_id, duplicate: true }
  const [card] = await dual(
    createCards(db, [{ project_id: id, title: event.title, body: event.body, human: true }]),
  )
  if (!card) throw conflict('NO_CARD', 'No card created')
  await db.insert(hookLinks).values({ project_id: id, external_key: event.key, card_id: card.id })
  return { card_id: card.id }
}

export const receive = async (ctx: AppContext, id: number, req: Request) => {
  const raw = await req.text()
  if (raw.length > 1024 * 1024) return new Response(null, { status: 413 })
  const [row] = await ctx.db.select().from(webhooks).where(eq(webhooks.project_id, id))
  if (!row || !verified(row.provider, secret(ctx, id, row.generation), raw, req.headers))
    return new Response(null, { status: 401 })
  let event
  try {
    event = parseEvent(row.provider, raw, req.headers)
  } catch {
    return new Response('Invalid webhook body or missing idempotency key', { status: 400 })
  }
  if (!event) return { ignored: true }
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, id)).for('update')
    if (!p || p.archived) return { ignored: true }
    return deliver(tx, id, event)
  })
}

const genericCard = (v: Record<string, unknown>, headers: Headers): Event => {
  const key = headers.get('idempotency-key')
  if (!key || key.length > 200)
    throw invalid('BAD_EVENT', 'Supply an Idempotency-Key up to 200 characters')
  return { kind: 'card', key: 'generic:' + key, title: str(v['title']), body: str(v['body']) }
}
