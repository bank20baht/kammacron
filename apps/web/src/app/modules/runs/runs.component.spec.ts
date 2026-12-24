import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'

import { LiveService } from '../../services/live.service'
import { RunsComponent } from './runs.component'

type Page = {
  query(): Record<string, unknown>
  failed(): boolean
  search(term: string): void
  setStatus(selected: string[]): void
  sortBy(event: { key?: string; direction?: 'asc' | 'desc' | null }): void
  go(page: number): void
}

/** The page without its template: what it asks the server for, and what it writes to the address. */
const open = (address: Record<string, string> = {}, runs: Record<string, unknown> = {}) => {
  const bodies: unknown[] = []
  const live = {
    subscribe: (_method: string, path: string, input?: { body?: unknown }) => {
      if (path === '/api/runs/search') bodies.push(input?.body)
      const state = {
        status: 'live',
        data: undefined,
        error: undefined,
        pending: false,
        ...(path === '/api/runs/search' ? runs : {}),
      }
      return { state: () => state, listen: () => () => undefined, close: () => undefined }
    },
  }
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: LiveService, useValue: { live } }],
  })
  TestBed.overrideComponent(RunsComponent, { set: { template: '', imports: [] } })
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
  const fixture = TestBed.createComponent(RunsComponent)
  for (const [key, value] of Object.entries(address)) fixture.componentRef.setInput(key, value)
  fixture.detectChanges()
  return { fixture, page: fixture.componentInstance as unknown as Page, navigate, bodies }
}

describe('the runs page', () => {
  it('asks for the first page of everything at a bare address', () => {
    const { fixture, page } = open()
    expect(page.query()).toEqual({
      term: undefined,
      sort: undefined,
      filter: undefined,
      page: 1,
      pageSize: 50,
    })
    fixture.destroy()
  })

  it('reads the search, the filters, the sort and the page from the address', () => {
    const { fixture, page, bodies } = open({
      q: ' deploy ',
      status: 'failed',
      project: '3',
      sort: 'started:desc',
      page: '4',
    })
    const query = {
      term: 'deploy',
      sort: { key: 'started', dir: 'desc' },
      filter: {
        match: 'all',
        conditions: [
          { field: 'status', op: 'eq', value: 'failed' },
          { field: 'project', op: 'eq', value: '3' },
        ],
      },
      page: 4,
      pageSize: 50,
    }
    expect(page.query()).toEqual(query)
    // and that is what the server is asked for
    expect(bodies.at(-1)).toEqual(query)
    fixture.destroy()
  })

  it('leaves out what an address should not name', () => {
    const { fixture, page } = open({ status: 'nonsense', sort: 'secret:up', page: '-2' })
    expect(page.query()).toMatchObject({ sort: undefined, filter: undefined, page: 1 })
    fixture.destroy()
  })

  it('writes each change to the address, back on the first page, without a history entry', () => {
    const { fixture, page, navigate } = open({ page: '4' })
    const last = () => navigate.mock.calls.at(-1)
    page.search('deploy')
    expect(last()).toEqual([
      [],
      { queryParams: { page: null, q: 'deploy' }, queryParamsHandling: 'merge', replaceUrl: true },
    ])
    page.setStatus(['running', 'failed'])
    expect(last()?.[1]?.queryParams).toEqual({ page: null, status: 'failed' })
    page.setStatus([])
    expect(last()?.[1]?.queryParams).toEqual({ page: null, status: null })
    page.sortBy({ key: 'cost', direction: 'asc' })
    expect(last()?.[1]?.queryParams).toEqual({ page: null, sort: 'cost:asc' })
    page.go(3)
    expect(last()?.[1]?.queryParams).toEqual({ page: 3 })
    fixture.destroy()
  })

  it('says the list failed only when there is nothing to show', () => {
    const down = open({}, { status: 'offline' })
    expect(down.page.failed()).toBe(true)
    down.fixture.destroy()
    TestBed.resetTestingModule()
    const stale = open({}, { status: 'offline', data: { rows: [], total: 0 } })
    expect(stale.page.failed()).toBe(false)
    stale.fixture.destroy()
  })
})
