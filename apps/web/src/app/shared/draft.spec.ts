import { dialog } from '@20baht/ui/overlay'

import { t } from '../core/i18n/i18n.service'
import { draftQuestion, modalDraft, typedIn } from './draft'

describe('a draft asks before it is put away', () => {
  afterEach(() => vi.restoreAllMocks())

  it('asks once for two ways out taken at the same time', async () => {
    let answer: (leave: boolean) => void = () => undefined
    const confirm = vi.spyOn(dialog, 'confirm').mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        }),
    )
    const ask = draftQuestion(t)
    const first = ask()
    const second = ask()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith(
      'The changes you have not saved will be lost.',
      expect.objectContaining({ confirmText: 'Discard and leave', cancelText: 'Stay' }),
    )
    answer(true)
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    // answered: the next way out asks again
    void ask()
    expect(confirm).toHaveBeenCalledTimes(2)
  })
})

describe('a modal with something typed into it', () => {
  afterEach(() => vi.restoreAllMocks())

  it('closes at once while nothing was entered', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const done = vi.fn()
    await modalDraft(t, done).close('escape')
    expect(confirm).not.toHaveBeenCalled()
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('stays open when the person stays, and closes when they discard', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const done = vi.fn()
    const draft = modalDraft(t, done)
    draft.touched = true
    await draft.close('scrim')
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(done).not.toHaveBeenCalled()
    confirm.mockResolvedValue(true)
    await draft.close('button')
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('does not ask about a dialog the browser has already closed', async () => {
    const confirm = vi.spyOn(dialog, 'confirm').mockResolvedValue(false)
    const done = vi.fn()
    const draft = modalDraft(t, done)
    draft.touched = true
    await draft.close('browser')
    expect(confirm).not.toHaveBeenCalled()
    expect(done).toHaveBeenCalledTimes(1)
  })
})

describe('a form asked whether it holds an edit', () => {
  /** A form whose last keys still wait: it is dirty only once they have landed. */
  const form = (waiting: boolean, dirty = false) => {
    const element = {
      dirty,
      flushed: 0,
      flushTyped() {
        element.flushed++
        if (waiting) element.dirty = true
      },
    }
    return { element }
  }

  it('counts keys a form has not reported yet', () => {
    const typing = form(true)
    expect(typedIn(form(false), undefined, typing)).toBe(true)
    expect(typing.element.flushed).toBe(1)
  })

  it('says no for forms with nothing typed, and for none at all', () => {
    expect(typedIn(form(false), form(false))).toBe(false)
    expect(typedIn(undefined)).toBe(false)
    expect(typedIn()).toBe(false)
  })

  it('asks every form, so no keys are left waiting in a later one', () => {
    const first = form(false, true)
    const second = form(true)
    expect(typedIn(first, second)).toBe(true)
    expect(second.element.flushed).toBe(1)
  })
})
