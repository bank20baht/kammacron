import { TestBed, type ComponentFixture } from '@angular/core/testing'
import type { BahtForm } from '@20baht/ui'
import { dialog } from '@20baht/ui/overlay'
import { Api } from '@kammacron/kit'
import { of } from 'rxjs'

import { NewCardComponent } from './new-card.component'

/** Flush Angular and the elements. */
const settle = async (fixture: ComponentFixture<NewCardComponent>) => {
  const root = fixture.nativeElement as HTMLElement
  for (let pass = 0; pass < 4; pass++) {
    fixture.detectChanges()
    await fixture.whenStable()
    await Promise.all(
      [...root.querySelectorAll<BahtForm>('baht-form-modal, baht-form-modal *')].map(
        (el) => el.updateComplete,
      ),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return root
}

const open = async () => {
  const api = { cards: { batch: { post: () => of([{ id: 5 }]) } } }
  TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: { client: { api } } }] })
  const fixture = TestBed.createComponent(NewCardComponent)
  fixture.componentRef.setInput('projects', [{ id: 1, name: 'Shop' }])
  fixture.componentRef.setInput('project', 1)
  fixture.componentRef.setInput('open', true)
  let closed = 0
  fixture.componentInstance.closed.subscribe(() => closed++)
  const root = await settle(fixture)
  /** Cancel, Escape, × or the scrim, as the modal reports them. */
  const close = async (reason = 'cancel') => {
    root
      .querySelector('baht-form-modal')
      ?.dispatchEvent(new CustomEvent('baht-close', { detail: { reason } }))
    await settle(fixture)
  }
  const type = async (title: string) => {
    root.querySelector<BahtForm>('baht-form')?.setValue({ title })
    await settle(fixture)
  }
  return { fixture, close, type, closed: () => closed }
}

describe('the new card modal', () => {
  afterEach(() => vi.restoreAllMocks())

  it('closes at once while nothing was entered', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const modal = await open()
    await modal.close()
    expect(confirm).not.toHaveBeenCalled()
    expect(modal.closed()).toBe(1)
    modal.fixture.destroy()
  })

  it('asks before Cancel throws away a card being written', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const modal = await open()
    await modal.type('Fix the footer')
    await modal.close()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(modal.closed()).toBe(0)

    // discard: it closes
    confirm.mockResolvedValue(true)
    await modal.close('escape')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(modal.closed()).toBe(1)
    modal.fixture.destroy()
  })
})
