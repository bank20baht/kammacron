import { TestBed, type ComponentFixture } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import type { BahtForm } from '@20baht/ui'
import { Api } from '@kammacron/kit'

import { LiveService } from '../../services/live.service'
import { ReviewComponent } from './review.component'

const lean = (id: number) => ({
  id,
  project_id: 1,
  title: `Card ${String(id)}`,
  updated_at: '2026-12-01T09:00:00Z',
  review_reason: 'check it',
})
const full = (id: number) => ({
  ...lean(id),
  body: '',
  status: 'review',
  human: false,
  priority: 0,
  tags: [],
  waits_on: [],
  last_run: null,
  attachments: [],
  comments: [],
})

/** A live server whose review queue the test changes under the page. */
const server = (queue: number[]) => {
  let ids = queue
  const hearing = new Set<(state: unknown) => void>()
  const answer = (data: unknown) => ({ status: 'live', data, error: undefined, pending: false })
  const live = {
    subscribe: (_method: string, path: string, input?: { params?: { id: string } }) => {
      if (path === '/api/cards')
        return {
          state: () => answer(ids.map(lean)),
          listen: (listener: (state: unknown) => void) => {
            hearing.add(listener)
            return () => hearing.delete(listener)
          },
          close: () => undefined,
        }
      const data = path === '/api/projects' ? [] : full(Number(input?.params?.id))
      return { state: () => answer(data), listen: () => () => undefined, close: () => undefined }
    },
  }
  /** Someone decides a card: the queue is sent again without it. */
  const setQueue = (next: number[]) => {
    ids = next
    for (const listener of hearing) listener(answer(ids.map(lean)))
  }
  return { live, setQueue }
}

const open = async (queue: number[]) => {
  const { live, setQueue } = server(queue)
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: LiveService, useValue: { live } },
      { provide: Api, useValue: { client: { api: {} } } },
    ],
  })
  const fixture: ComponentFixture<ReviewComponent> = TestBed.createComponent(ReviewComponent)
  const root = fixture.nativeElement as HTMLElement
  const settle = async () => {
    for (let pass = 0; pass < 4; pass++) {
      fixture.detectChanges()
      await fixture.whenStable()
      await Promise.all(
        [...root.querySelectorAll<BahtForm>('baht-form, baht-form *')].map(
          (el) => el.updateComplete,
        ),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  await settle()
  const form = (formId: string) => {
    const el = [...root.querySelectorAll<BahtForm>('baht-form')].find(
      (f) => f.form.form_id === formId,
    )
    if (!el) throw new Error(`no ${formId} form`)
    return el
  }
  /** The card the detail side shows, by the title in its form. */
  const shown = () => form('card').getData()['title']
  return { fixture, root, settle, setQueue, form, shown }
}

describe('the review page', () => {
  it('moves on to the next card when the one shown is decided', async () => {
    const page = await open([3, 5, 8])
    expect(page.shown()).toBe('Card 3')
    page.setQueue([5, 8])
    await page.settle()
    expect(page.shown()).toBe('Card 5')
    page.fixture.destroy()
  })

  it('keeps a card that left the queue while a comment is being written on it', async () => {
    const page = await open([3, 5])
    page.form('comment').setValue({ body: 'Before this goes: the footer too' })
    await page.settle()

    // someone else approves it, then the last card as well: the queue is empty
    page.setQueue([5])
    await page.settle()
    expect(page.shown()).toBe('Card 3')
    expect(page.form('comment').getData()['body']).toBe('Before this goes: the footer too')
    page.setQueue([])
    await page.settle()
    expect(page.shown()).toBe('Card 3')
    expect(page.root.querySelector('baht-empty-state')).toBeNull()

    // the comment dropped: nothing is held, and the queue is empty
    page.form('comment').reset()
    await page.settle()
    expect(page.root.querySelector('app-card-dialog')).toBeNull()
    expect(page.root.querySelector('baht-empty-state')).not.toBeNull()
    page.fixture.destroy()
  })

  it('goes on down the queue as it was once the draft is gone', async () => {
    const page = await open([3, 5, 8])
    page.form('card').setValue({ title: 'Renamed, not saved' })
    await page.settle()
    page.setQueue([5, 8])
    await page.settle()
    expect(page.shown()).toBe('Renamed, not saved')

    // Cancel on the card
    const cancel = [...page.root.querySelectorAll<HTMLElement>('baht-button')].find((b) =>
      b.textContent.includes('Cancel'),
    )
    cancel?.click()
    await page.settle()
    expect(page.shown()).toBe('Card 5')
    page.fixture.destroy()
  })
})
