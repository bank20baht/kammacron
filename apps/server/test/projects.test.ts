import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { testApp, type TestApp } from './helpers'

type Project = {
  id: number
  slug: string
  repo_path: string | null
  doing_schedule: number | null
  review_schedule: number | null
}
type Refusal = { code: string; message: string }

let t: TestApp
let demo: Project

beforeEach(async () => {
  t = await testApp()
  demo = await t.json<Project>('POST', '/api/projects', { slug: 'demo', name: 'Demo' })
})
afterEach(() => t.close())

const refusal = async (method: string, path: string, body: unknown) => {
  const response = await t.call(method, path, body)
  return { status: response.status, ...((await response.json()) as Refusal) }
}

const job = (projectId: number, name: string) =>
  t.json<{ id: number }>('POST', `/api/projects/${String(projectId)}/schedules`, {
    name,
    command: 'true',
    cron: '@yearly',
  })

describe("a project's slug", () => {
  test('renaming to one that is taken is refused as taken, not an error of the database', async () => {
    const other = await t.json<Project>('POST', '/api/projects', { slug: 'other', name: 'Other' })
    const taken = await refusal('PATCH', `/api/projects/${String(other.id)}`, { slug: 'demo' })
    expect(taken).toMatchObject({ status: 409, code: 'SLUG_TAKEN' })
    // its own slug again is no change, and another one is free
    const same = await t.json<Project>('PATCH', `/api/projects/${String(other.id)}`, {
      slug: 'other',
    })
    expect(same.slug).toBe('other')
    const renamed = await t.json<Project>('PATCH', `/api/projects/${String(other.id)}`, {
      slug: 'third',
    })
    expect(renamed.slug).toBe('third')
  })
})

describe("a project's directory", () => {
  test('is kept absolute, with no trailing slash and no `..`', async () => {
    const made = await t.json<Project>('POST', '/api/projects', {
      slug: 'made',
      name: 'Made',
      repo_path: '/work/shop/',
    })
    expect(made.repo_path).toBe('/work/shop')
    const moved = await t.json<Project>('PATCH', `/api/projects/${String(demo.id)}`, {
      repo_path: ' /work//api/../site/ ',
    })
    expect(moved.repo_path).toBe('/work/site')
  })

  test('a relative one is refused, `~` too: the server would read it from where it started', async () => {
    for (const repo_path of ['shop', './shop', '../shop', '~/shop']) {
      const made = await refusal('POST', '/api/projects', { slug: 'rel', name: 'Rel', repo_path })
      expect(made).toMatchObject({ status: 422, code: 'BAD_REPO_PATH' })
      const moved = await refusal('PATCH', `/api/projects/${String(demo.id)}`, { repo_path })
      expect(moved).toMatchObject({ status: 422, code: 'BAD_REPO_PATH' })
    }
  })

  test('none is none: null, or left empty', async () => {
    const set = await t.json<Project>('PATCH', `/api/projects/${String(demo.id)}`, {
      repo_path: '/work/shop',
    })
    expect(set.repo_path).toBe('/work/shop')
    const empty = await t.json<Project>('PATCH', `/api/projects/${String(demo.id)}`, {
      repo_path: '  ',
    })
    expect(empty.repo_path).toBeNull()
    const cleared = await t.json<Project>('PATCH', `/api/projects/${String(demo.id)}`, {
      repo_path: null,
    })
    expect(cleared.repo_path).toBeNull()
  })
})

describe('the cron job a move wakes', () => {
  test("is one of the project's own: another project's, or none there is, is refused", async () => {
    const other = await t.json<Project>('POST', '/api/projects', { slug: 'other', name: 'Other' })
    const mine = await job(demo.id, 'mine')
    const theirs = await job(other.id, 'theirs')
    const path = `/api/projects/${String(demo.id)}`

    for (const body of [
      { doing_schedule: theirs.id },
      { review_schedule: theirs.id },
      { review_schedule: 9999 },
      { doing_schedule: mine.id, review_schedule: theirs.id },
    ])
      expect(await refusal('PATCH', path, body)).toMatchObject({ status: 422, code: 'BAD_RULE' })

    const set = await t.json<Project>('PATCH', path, {
      doing_schedule: mine.id,
      review_schedule: mine.id,
    })
    expect([set.doing_schedule, set.review_schedule]).toEqual([mine.id, mine.id])
    const off = await t.json<Project>('PATCH', path, { doing_schedule: null })
    expect([off.doing_schedule, off.review_schedule]).toEqual([null, mine.id])
  })

  test('a project being made has no cron jobs yet to name', async () => {
    const theirs = await job(demo.id, 'theirs')
    const made = await refusal('POST', '/api/projects', {
      slug: 'new',
      name: 'New',
      doing_schedule: theirs.id,
    })
    expect(made).toMatchObject({ status: 422, code: 'BAD_RULE' })
  })
})
