import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { runs } from '../src/db/schema'
import { must, testApp, type TestApp } from './helpers'

let t: TestApp
beforeEach(async () => {
  t = await testApp()
})
afterEach(() => t.close())

type RpcBody = {
  result?: {
    tools?: { name: string }[]
    isError?: boolean
    content?: { type: string; text: string }[]
  }
}

let rpcId = 0
const rpc = async (method: string, params: unknown, headers: Record<string, string> = {}) => {
  const response = await t.call(
    'POST',
    '/mcp',
    { jsonrpc: '2.0', id: ++rpcId, method, params },
    {
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...headers,
    },
  )
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : {}) as RpcBody }
}

describe('mcp', () => {
  test('lists only the tools meant for Claude: no settings, review decisions or token', async () => {
    const { status, body } = await rpc('tools/list', {})
    expect(status).toBe(200)
    const names = must(body.result?.tools)
      .map((tool) => tool.name)
      .sort()
    expect(names).toEqual([
      'add_comment',
      'archive_card',
      'create_cards',
      'get_calendar',
      'get_card',
      'get_run',
      'list_cards',
      'list_projects',
      'list_schedule_runs',
      'move_card',
      'update_card',
      'upload_image',
    ])
  })

  test('refuses a call without the token', async () => {
    const { status } = await rpc('tools/list', {}, { authorization: 'Bearer wrong' })
    expect(status).toBe(401)
  })

  test('list_cards answers a tool with titles, and a bounded number of them; the web app gets what it asks for', async () => {
    const project = await t.json<{ id: number }>('POST', '/api/projects', { slug: 'p', name: 'P' })
    for (let batch = 0; batch < 3; batch++)
      await t.json('POST', '/api/cards/batch', {
        cards: Array.from({ length: 40 }, (_, i) => ({
          project_id: project.id,
          title: `card ${String(batch * 40 + i)}`,
          body: 'a long description '.repeat(50),
        })),
      })
    type Row = { title: string; body: string }
    const cardsOf = (answer: { body: RpcBody }) =>
      JSON.parse(must(answer.body.result?.content?.[0]).text) as Row[]
    const listed = cardsOf(await rpc('tools/call', { name: 'list_cards', arguments: {} }))
    expect(listed).toHaveLength(100)
    expect(listed.every((card) => card.body === '')).toBe(true)
    // it can ask for the bodies, and for fewer or more
    const asked = cardsOf(
      await rpc('tools/call', { name: 'list_cards', arguments: { lean: 'false', limit: 2 } }),
    )
    expect(asked).toHaveLength(2)
    expect(asked[0]?.body).toContain('a long description')
    // the board, not a tool: every card, as before
    const board = await t.json<Row[]>('GET', '/api/cards')
    expect(board).toHaveLength(120)
    expect(board[0]?.body).toContain('a long description')
  })

  test("a tool call runs the route; a comment from the worker's run is marked as the worker's", async () => {
    const project = await t.json<{ id: number }>('POST', '/api/projects', { slug: 'p', name: 'P' })
    const created = await rpc('tools/call', {
      name: 'create_cards',
      arguments: { cards: [{ project_id: project.id, title: 'from mcp', tags: ['auto-pilot'] }] },
    })
    expect(created.body.result?.isError).toBeFalsy()
    const [card] = JSON.parse(must(created.body.result?.content?.[0]).text) as { id: number }[]

    t.ctx.worker.runTokens.set('token-of-run-seven', { runId: 7, cardId: must(card).id })
    await rpc(
      'tools/call',
      { name: 'add_comment', arguments: { id: String(must(card).id), body: 'done in abc123' } },
      { authorization: 'Bearer token-of-run-seven' },
    )
    await rpc('tools/call', {
      name: 'add_comment',
      arguments: { id: String(must(card).id), body: 'from a desktop client' },
    })
    const full = await t.json<{ comments: { author: string; run_id: number | null }[] }>(
      'GET',
      `/api/cards/${String(must(card).id)}`,
    )
    expect(full.comments.map((c) => [c.author, c.run_id])).toEqual([
      ['claude-worker', 7],
      ['mcp', null],
    ])
  })
})

describe('a run and other projects', () => {
  const RUN = 'token-of-run-seven'
  const make = async (projectId: number, run?: string) => {
    const { body } = await rpc(
      'tools/call',
      {
        name: 'create_cards',
        arguments: { cards: [{ project_id: projectId, title: 'more work', tags: ['auto-pilot'] }] },
      },
      run === undefined ? {} : { authorization: `Bearer ${run}` },
    )
    return body.result?.isError ? must(body.result.content?.[0]).text : null
  }
  const two = async () => {
    const mine = await t.json<{ id: number }>('POST', '/api/projects', { slug: 'a', name: 'A' })
    const other = await t.json<{ id: number }>('POST', '/api/projects', { slug: 'b', name: 'B' })
    const [card] = await t.json<{ id: number }[]>('POST', '/api/cards/batch', {
      cards: [{ project_id: mine.id, title: 'a card', tags: ['auto-pilot'] }],
    })
    return { mine: mine.id, other: other.id, card: must(card).id }
  }
  const cardsOf = async (projectId: number) =>
    (await t.json<unknown[]>('GET', `/api/cards?project_id=${String(projectId)}`)).length

  test('a worker round’s run makes cards in its card’s project, and in no other', async () => {
    const { mine, other, card } = await two()
    t.ctx.worker.runTokens.set(RUN, { runId: 7, cardId: card })
    expect(await make(other, RUN)).toContain('NOT_YOUR_PROJECT')
    expect(await cardsOf(other)).toBe(0)
    expect(await make(mine, RUN)).toBeNull()
    expect(await cardsOf(mine)).toBe(2)
  })

  test('an agent cron job’s run makes cards in its own project, and in no other', async () => {
    const { mine, other } = await two()
    t.ctx.worker.runTokens.set(RUN, { runId: 7, projectId: mine })
    expect(await make(other, RUN)).toContain('NOT_YOUR_PROJECT')
    expect(await cardsOf(other)).toBe(0)
    expect(await make(mine, RUN)).toBeNull()
  })

  test('the owner’s own client makes cards anywhere', async () => {
    const { other } = await two()
    expect(await make(other)).toBeNull()
    expect(await cardsOf(other)).toBe(1)
  })
})

describe('taking a card', () => {
  const RUN = 'token-of-run-seven'
  type Held = { status: string; claimed_by_run: number | null }

  /** One card in a project, and the token of an agent schedule's run there. */
  const board = async (card: Record<string, unknown> = { tags: ['auto-pilot'] }) => {
    const project = await t.json<{ id: number }>('POST', '/api/projects', { slug: 'p', name: 'P' })
    const [made] = await t.json<{ id: number }[]>('POST', '/api/cards/batch', {
      cards: [{ project_id: project.id, title: 'a card', ...card }],
    })
    t.ctx.worker.runTokens.set(RUN, { runId: 7, projectId: project.id })
    return { project: project.id, card: must(made).id }
  }
  const owner = (id: number, status: string) =>
    t.json('POST', `/api/cards/${String(id)}/move`, { status })
  const held = async (id: number) => {
    const card = await t.json<Held>('GET', `/api/cards/${String(id)}`)
    return [card.status, card.claimed_by_run]
  }
  /** What the tool said when it refused; null when it did it. */
  const move = async (id: number, status: string, run?: string) => {
    const { body } = await rpc(
      'tools/call',
      { name: 'move_card', arguments: { id: String(id), status } },
      run === undefined ? {} : { authorization: `Bearer ${run}` },
    )
    return body.result?.isError ? must(body.result.content?.[0]).text : null
  }

  test('a run does not take the card a person’s client works on', async () => {
    const { card } = await board()
    expect(await move(card, 'doing')).toBeNull()
    expect(await move(card, 'doing', RUN)).toContain('is in doing')
    expect(await held(card)).toEqual(['doing', null])
  })

  test('a person’s client does not take the card a run works on, and is told which run', async () => {
    const { card } = await board()
    expect(await move(card, 'doing', RUN)).toBeNull()
    expect(await move(card, 'doing')).toContain('run 7 has it')
    expect(await held(card)).toEqual(['doing', 7])
    // the run asks again, and finishes
    expect(await move(card, 'doing', RUN)).toBeNull()
    expect(await move(card, 'done', RUN)).toBeNull()
    expect(await held(card)).toEqual(['done', null])
  })

  test('of many takers at once, one gets it', async () => {
    const { card } = await board()
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, i) => move(card, 'doing', i % 2 ? RUN : undefined)),
    )
    // the run may ask again for what it has: either it won all its asks, or one client won once
    const [, holder] = await held(card)
    expect(answers.filter((said) => said === null)).toHaveLength(holder === 7 ? 3 : 1)
  })

  test('a run takes only what is open to agents; a person’s client, what its person says', async () => {
    const { project, card } = await board({ human: true, tags: ['auto-pilot'] })
    const [untagged, first, waiting] = await t.json<{ id: number }[]>('POST', '/api/cards/batch', {
      cards: [
        { project_id: project, title: 'untagged' },
        { project_id: project, title: 'first', ref: 'first' },
        { project_id: project, title: 'waiting', tags: ['auto-pilot'], waits_on: ['first'] },
      ],
    })
    expect(await move(card, 'doing', RUN)).toContain('a person')
    expect(await move(must(untagged).id, 'doing', RUN)).toContain('not tagged')
    expect(await move(must(waiting).id, 'doing', RUN)).toContain('waits on')
    await owner(must(first).id, 'done')
    expect(await move(must(waiting).id, 'doing', RUN)).toBeNull()
    expect(await move(card, 'doing')).toBeNull()
  })

  test('a finished card is not taken; the owner moves a card anywhere', async () => {
    const { card } = await board()
    await owner(card, 'done')
    expect(await move(card, 'doing')).toContain('is in done')
    await owner(card, 'doing')
    await owner(card, 'doing')
    expect(await held(card)).toEqual(['doing', null])
  })

  test('the schedule a project runs on doing takes the card its owner put there', async () => {
    const { project, card } = await board()
    const job = await t.json<{ id: number }>('POST', `/api/projects/${String(project)}/schedules`, {
      name: 'on doing',
      agent: 'codex',
      prompt: 'x',
      cron: '@yearly',
    })
    await t.ctx.db.insert(runs).values({ id: 7, project_id: project, schedule_id: job.id })
    await owner(card, 'doing')
    expect(await move(card, 'doing', RUN)).toContain('is in doing')
    await t.json('PATCH', `/api/projects/${String(project)}`, { doing_schedule: job.id })
    expect(await move(card, 'doing', RUN)).toBeNull()
    expect(await held(card)).toEqual(['doing', 7])
  })
})
