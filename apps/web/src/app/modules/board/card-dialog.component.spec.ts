import { TestBed, type ComponentFixture } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import type { BahtForm, BahtMarkdownView } from '@20baht/ui'
import { dialog } from '@20baht/ui/overlay'
import { Api } from '@kammacron/kit'
import { of, throwError } from 'rxjs'

import { LiveService } from '../../services/live.service'
import { CardDialogComponent } from './card-dialog.component'

const card = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  project_id: 1,
  title: `Card ${String(id)}`,
  body: 'What to do',
  status: 'todo',
  human: false,
  priority: 0,
  tags: ['auto-pilot', 'web'],
  waits_on: [],
  review_reason: null,
  last_run: null,
  attachments: [],
  comments: [
    {
      id: 1,
      author: 'claude-worker',
      run_id: 3,
      created_at: '2026-12-01T09:00:00Z',
      body: '**Done.** ![the page](/files/9)',
    },
  ],
  ...over,
})

/** A fake server: the cards it holds, what was sent to it, and whether a comment is refused. */
const server = (cards: Record<number, ReturnType<typeof card>>) => {
  const sent: { comments: string[]; approved: number[]; patches: unknown[] } = {
    comments: [],
    approved: [],
    patches: [],
  }
  const state = { commentsFail: false }
  const live = {
    subscribe: (_method: string, _path: string, input: { params: { id: string } }) => ({
      state: () => ({
        status: 'live',
        data: cards[Number(input.params.id)],
        error: undefined,
        pending: false,
      }),
      listen: () => () => undefined,
      close: () => undefined,
    }),
  }
  const api = {
    cards: ({ id }: { id: string }) => ({
      patch: (patch: unknown) => {
        sent.patches.push(patch)
        return of({})
      },
      comments: {
        post: ({ body }: { body: string }) => {
          if (state.commentsFail)
            return throwError(() => ({
              status: 503,
              value: { message: 'The worker is restarting' },
            }))
          sent.comments.push(body)
          return of({})
        },
      },
      approve: {
        post: () => {
          sent.approved.push(Number(id))
          return of({})
        },
      },
    }),
  }
  return { live, api, sent, state }
}

/** Flush Angular and the elements. */
const settle = async (fixture: ComponentFixture<CardDialogComponent>) => {
  const root = fixture.nativeElement as HTMLElement
  for (let pass = 0; pass < 4; pass++) {
    fixture.detectChanges()
    await fixture.whenStable()
    await Promise.all(
      [...root.querySelectorAll<BahtForm>('baht-form, baht-form *')].map((el) => el.updateComplete),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return root
}

const open = async (cards: Record<number, ReturnType<typeof card>>, id = 12) => {
  const { live, api, sent, state } = server(cards)
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: LiveService, useValue: { live } },
      { provide: Api, useValue: { client: { api } } },
    ],
  })
  const fixture = TestBed.createComponent(CardDialogComponent)
  fixture.componentRef.setInput('cardId', id)
  const root = await settle(fixture)
  const form = (formId: string) => {
    const el = [...root.querySelectorAll<BahtForm>('baht-form')].find(
      (f) => f.form.form_id === formId,
    )
    if (!el) throw new Error(`no ${formId} form`)
    return el
  }
  const press = async (label: string) => {
    const button = [...root.querySelectorAll<HTMLElement>('baht-button')].find((b) =>
      b.textContent.includes(label),
    )
    if (!button) throw new Error(`no ${label} button`)
    button.click()
    await settle(fixture)
  }
  /** As a person typing into a field: the form takes it as an edit. */
  const type = async (formId: string, patch: Record<string, unknown>) => {
    form(formId).setValue(patch)
    await settle(fixture)
  }
  return { fixture, root, dialog: fixture.componentInstance, form, press, type, sent, state }
}

describe('the card dialog', () => {
  afterEach(() => vi.restoreAllMocks())

  it('Cancel puts the card’s own values back, not an empty form', async () => {
    const page = await open({ 12: card(12) })
    await page.type('card', { title: 'Typed over', priority: 4 })
    expect(page.dialog.hasDraft()).toBe(true)
    await page.press('Cancel')
    expect(page.form('card').getData()).toMatchObject({
      title: 'Card 12',
      priority: 0,
      tags: ['web'],
      owner: 'autopilot',
    })
    expect(page.dialog.hasDraft()).toBe(false)
    page.fixture.destroy()
  })

  it('may be put away at once with nothing typed, and asks with a draft', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const page = await open({ 12: card(12) })
    expect(page.dialog.canLeave()).toBe(true)
    expect(confirm).not.toHaveBeenCalled()

    await page.type('card', { title: 'Half a thought' })
    // stay: the draft is still there
    expect(await page.dialog.canLeave()).toBe(false)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(page.form('card').getData()['title']).toBe('Half a thought')

    // discard and leave: the draft goes, and nothing is left to ask about
    confirm.mockResolvedValue(true)
    expect(await page.dialog.canLeave()).toBe(true)
    await settle(page.fixture)
    expect(page.form('card').getData()['title']).toBe('Card 12')
    expect(page.dialog.canLeave()).toBe(true)
    page.fixture.destroy()
  })

  it('a comment being written is a draft too', async () => {
    vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const page = await open({ 12: card(12) })
    await page.type('comment', { body: 'One more thing' })
    expect(page.dialog.hasDraft()).toBe(true)
    expect(await page.dialog.canLeave()).toBe(false)
    page.fixture.destroy()
  })

  it('keeps a comment the server refused, and empties the box once it is posted', async () => {
    const page = await open({ 12: card(12) })
    page.state.commentsFail = true
    await page.type('comment', { body: 'Please also fix the footer' })
    await page.press('Comment')
    expect(page.sent.comments).toEqual([])
    expect(page.root.textContent).toContain('The worker is restarting')
    expect(page.form('comment').getData()['body']).toBe('Please also fix the footer')

    page.state.commentsFail = false
    await page.press('Comment')
    expect(page.sent.comments).toEqual(['Please also fix the footer'])
    expect(page.form('comment').getData()['body'] ?? '').toBe('')
    expect(page.dialog.hasDraft()).toBe(false)
    page.fixture.destroy()
  })

  it('draws a comment as markdown, with images from this server only', async () => {
    const page = await open({ 12: card(12) })
    const view = page.root.querySelector<BahtMarkdownView>('baht-markdown-view')
    expect(view?.source).toBe('**Done.** ![the page](/files/9)')
    expect(view?.allowImage?.('/files/9')).toBe(true)
    expect(view?.allowImage?.('https://elsewhere.example/pixel.png')).toBe(false)
    expect(page.root.textContent).toContain('Claude (run 3)')
    page.fixture.destroy()
  })

  it('shows another card with nothing of the last one’s draft', async () => {
    // both cards agree on the priority and the tags: a form given only the new card would keep
    // the edits to them
    const page = await open({ 12: card(12), 13: card(13) })
    await page.type('card', { priority: 7, tags: ['web', 'urgent'] })
    page.fixture.componentRef.setInput('cardId', 13)
    await settle(page.fixture)
    expect(page.form('card').getData()).toMatchObject({
      title: 'Card 13',
      priority: 0,
      tags: ['web'],
    })
    expect(page.dialog.hasDraft()).toBe(false)
    page.fixture.destroy()
  })

  it('holds a decision back while the card’s fields have unsaved edits', async () => {
    const page = await open({ 12: card(12, { status: 'review', review_reason: 'check it' }) })
    await page.type('card', { title: 'Renamed, not saved' })
    // Approve takes the card out of the queue: the edit would go with it unseen
    const pick = page.root.querySelector('baht-choice-group')
    pick?.dispatchEvent(new CustomEvent('baht-change', { detail: { value: 'approve' } }))
    await settle(page.fixture)
    await page.press('Approve')
    expect(page.sent.approved).toEqual([])
    expect(page.root.textContent).toContain('Save or cancel your changes to this card first.')

    await page.press('Cancel')
    await page.press('Approve')
    expect(page.sent.approved).toEqual([12])
    page.fixture.destroy()
  })
})
