import { dialog } from '@20baht/ui/overlay'

import type { Translate } from '../core/i18n/i18n.service'

/**
 * The one question a draft asks before it is put away (DESIGN.md, "Drafts are never lost
 * silently"): stay, or discard and go. Resolves true to go. Kept per page, so two ways out taken
 * at once (Escape, then a link) ask it once and get the same answer.
 */
export const draftQuestion = (t: Translate): (() => Promise<boolean>) => {
  let asking: Promise<boolean> | null = null
  return () => {
    asking ??= dialog
      .confirm(t('common.draft.message'), {
        title: t('common.draft.title'),
        tone: 'warning',
        confirmText: t('common.draft.discard'),
        cancelText: t('common.draft.stay'),
      })
      .finally(() => (asking = null))
    return asking
  }
}

/**
 * A modal that may hold something typed (a wizard, the new-card form). The host says when
 * something was entered (`touched`), and sends the modal's `baht-close` here: Escape, × and the
 * scrim then ask before the modal is put away. `browser`: the dialog is closed already (a second
 * Escape the browser takes for itself), there is nothing left to stay in.
 */
export const modalDraft = (t: Translate, done: () => void) => {
  const ask = draftQuestion(t)
  const draft = {
    touched: false,
    async close(reason: string): Promise<void> {
      if (draft.touched && reason !== 'browser' && !(await ask())) return
      done()
    },
  }
  return draft
}

/** A `<baht-form>` as a page holds it: what is needed to ask it about edits. */
type Typed = { element: { flushTyped(): void; dirty: boolean } }

/**
 * Whether any of these forms holds an edit, asked at this very moment. A form says it is dirty a
 * moment after the last key (its fields wait for the typing to pause), so the browser's Back
 * pressed right after a key would find the page's own `dirty` signal still unset and leave
 * without the question. The keys still waiting land first.
 */
export const typedIn = (...forms: readonly (Typed | undefined)[]): boolean => {
  let typed = false
  for (const form of forms) {
    form?.element.flushTyped()
    if (form?.element.dirty) typed = true
  }
  return typed
}
