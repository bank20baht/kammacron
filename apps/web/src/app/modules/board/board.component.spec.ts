import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { Api } from '@kammacron/kit'
import { throwError } from 'rxjs'

import { LiveService } from '../../services/live.service'
import { BoardComponent } from './board.component'

type Live = { status: string; data: unknown; error: unknown; pending: boolean }
const answered = (data: unknown): Live => ({
  status: 'live',
  data,
  error: undefined,
  pending: false,
})
const waiting: Live = { status: 'connecting', data: undefined, error: undefined, pending: false }
const refused: Live = {
  status: 'error',
  data: undefined,
  error: { status: 500, body: null },
  pending: false,
}

const PROJECT = {
  id: 1,
  slug: 'shop',
  name: 'Shop',
  repo_path: null,
  archived: false,
  playbooks: [],
}
const tile = (id: number, status: string, position: number) => ({
  id,
  status,
  position,
  project_id: 1,
  title: `Card ${String(id)}`,
  tags: [],
})

type Page = {
  state(): string
  byColumn(): Record<string, { id: number }[]>
  move(move: { id: number; to: string; before: number | null }): Promise<void>
  retry(): void
  git(): unknown
  canLeave(): boolean | Promise<boolean>
}

/** The page without its template: what it decides to draw, and what a move sends. */
const open = (slug: string | undefined, projects: Live, cards: Live) => {
  const sent: { path: string; body: unknown }[] = []
  const asked = signal(0)
  const live = {
    subscribe: (_method: string, path: string) => {
      asked.update((n) => n + 1)
      const state = path === '/api/projects' ? projects : cards
      return { state: () => state, listen: () => () => undefined, close: () => undefined }
    },
    mutate: (request: { path: string; body: unknown }) => {
      sent.push({ path: request.path, body: request.body })
      return Promise.resolve({})
    },
  }
  // the git read fails: the badge is an extra, the page must not stop for it
  const api = { projects: () => ({ git: { get: () => throwError(() => ({ status: 500 })) } }) }
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: LiveService, useValue: { live } },
      { provide: Api, useValue: { client: { api } } },
    ],
  })
  TestBed.overrideComponent(BoardComponent, { set: { template: '', imports: [] } })
  const fixture = TestBed.createComponent(BoardComponent)
  if (slug) fixture.componentRef.setInput('slug', slug)
  fixture.detectChanges()
  return { fixture, page: fixture.componentInstance as unknown as Page, sent, asked }
}

describe('the board', () => {
  it('says which of its states it is in', () => {
    const state = (slug: string | undefined, projects: Live, cards: Live) => {
      const { fixture, page } = open(slug, projects, cards)
      const now = page.state()
      fixture.destroy()
      TestBed.resetTestingModule()
      return now
    }
    expect(state(undefined, waiting, waiting)).toBe('loading')
    expect(state(undefined, refused, waiting)).toBe('failed')
    expect(state(undefined, answered([PROJECT]), refused)).toBe('failed')
    expect(state(undefined, answered([]), answered([]))).toBe('no-project')
    expect(state(undefined, answered([PROJECT]), waiting)).toBe('loading')
    expect(state('shop', answered([PROJECT]), answered([]))).toBe('board')
    // an address whose project is gone: said, not drawn as a project with no cards
    expect(state('gone', answered([PROJECT]), answered([]))).toBe('unknown')
  })

  it('Try again asks for the projects and the cards anew', async () => {
    const { fixture, page, asked } = open(undefined, refused, waiting)
    const before = asked()
    page.retry()
    fixture.detectChanges()
    await fixture.whenStable()
    expect(asked()).toBeGreaterThan(before)
    fixture.destroy()
  })

  it('goes on when the branch could not be read: no badge, no error', async () => {
    const { fixture, page } = open(
      'shop',
      answered([{ ...PROJECT, repo_path: '/srv/shop', last_checked_at: null }]),
      answered([]),
    )
    await fixture.whenStable()
    expect(page.git()).toBeUndefined()
    expect(page.state()).toBe('board')
    fixture.destroy()
  })

  it('draws Done from its newest card down, and lands a finished card on top', async () => {
    const cards = [tile(1, 'done', 1), tile(2, 'done', 2), tile(3, 'done', 3), tile(4, 'review', 1)]
    const { fixture, page, sent } = open(undefined, answered([PROJECT]), answered(cards))
    expect(page.byColumn()['done']?.map((c) => c.id)).toEqual([3, 2, 1])

    // from Review with no place asked for (Alt+→, or dropped on the column): the newest
    await page.move({ id: 4, to: 'done', before: null })
    expect(sent.at(-1)).toEqual({
      path: '/api/cards/4/move',
      body: { status: 'done', position: 4 },
    })
    // dropped in front of a tile: between it and the one above
    await page.move({ id: 4, to: 'done', before: 2 })
    expect(sent.at(-1)?.body).toEqual({ status: 'done', position: 2.5 })
    // a card of Done itself moved past the last tile: the oldest place
    await page.move({ id: 3, to: 'done', before: null })
    expect(sent.at(-1)?.body).toEqual({ status: 'done', position: 0 })
    fixture.destroy()
  })

  it('has no draft to ask about while no card is open', () => {
    const { fixture, page } = open(undefined, answered([PROJECT]), answered([]))
    expect(page.canLeave()).toBe(true)
    fixture.destroy()
  })
})
