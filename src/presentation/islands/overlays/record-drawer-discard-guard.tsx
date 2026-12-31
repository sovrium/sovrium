/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record sheet holding an unsaved edit asks before it lets go of it.
 *
 * Escape, a press outside the sheet, its header's Close and its Previous and
 * Next each pass through the sheet's guard (`use-record-drawer-discard.ts`): with nothing edited the
 * way out is taken at once; with an edit, an alert dialog asks « Discard
 * changes? ». « Keep editing » returns to the sheet with the edit in place,
 * « Discard » drops it and takes the way out it held (closes, or steps to the
 * next record). The footer's « Discard changes » and a save close the sheet
 * without asking: pressing them is the answer.
 *
 * The question is shadcn's alert dialog drawn on Base UI's dialog (the one the
 * sheet already loads), rendered inside the sheet so Base UI nests it: Escape
 * or a press on its overlay answers the question, never the sheet behind it.
 * It is opened non-modal (its own overlay drawn, Tab kept on its answers) because a
 * modal one hides every other node from assistive technology, the sheet
 * included, and the sheet holding the edit is what the question is about.
 */

import { Dialog } from '@base-ui/react/dialog'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import {
  computeDialogContentClasses,
  computeDialogDescriptionClasses,
  computeDialogFooterClasses,
  computeDialogHeaderClasses,
  computeDialogOverlayClasses,
  computeDialogTitleClasses,
} from '@/presentation/design/dialog-default-classes'
import type { DiscardGuard } from './use-record-drawer-discard'
import type { KeyboardEvent, ReactElement } from 'react'

/**
 * Tab and Shift+Tab go round the question's two answers: a non-modal popup
 * traps no focus of its own, and the sheet behind it is not the next stop.
 */
const keepTabInside = (event: KeyboardEvent<HTMLElement>): void => {
  if (event.key !== 'Tab') return
  const answers = event.currentTarget.querySelectorAll<HTMLElement>('button')
  const first = answers[0]
  const last = answers[answers.length - 1]
  const edge = event.shiftKey ? first : last
  if (edge === undefined || document.activeElement !== edge) return
  event.preventDefault()
  ;(event.shiftKey ? last : first)?.focus()
}

/** The question's words, in the page language; English when the host sent none. */
const wordsOf = (words: Readonly<Record<string, string>> | undefined, title: string) => ({
  question: words?.['question'] ?? 'Discard changes?',
  body: fillPlaceholders(words?.['body'] ?? 'Your edits to {title} will be lost.', { title }),
  keep: words?.['keep'] ?? 'Keep editing',
  discard: words?.['discard'] ?? 'Discard',
})

/** Keep editing, then Discard: the question's two answers. */
function QuestionFooter({
  keep,
  discard,
  onDiscard,
}: {
  readonly keep: string
  readonly discard: string
  readonly onDiscard: () => void
}): ReactElement {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={computeDialogFooterClasses('alert-dialog')}
    >
      <Dialog.Close
        data-slot="alert-dialog-cancel"
        className={computeButtonDefaultClasses({ variant: 'outline' })}
      >
        {keep}
      </Dialog.Close>
      <button
        type="button"
        data-slot="alert-dialog-action"
        className={computeButtonDefaultClasses({ variant: 'destructive' })}
        onClick={onDiscard}
      >
        {discard}
      </button>
    </div>
  )
}

/** « Discard changes? », over the sheet, while the guard holds a way out. */
export function DiscardQuestion({
  guard,
  title,
  words,
}: {
  readonly guard: DiscardGuard
  /** The record's name, for the sentence under the question. */
  readonly title: string
  readonly words: Readonly<Record<string, string>> | undefined
}): ReactElement {
  const text = wordsOf(words, title)
  return (
    <Dialog.Root
      modal={false}
      open={guard.asking}
      onOpenChange={(open) => {
        if (!open) guard.keep()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          forceRender
          data-slot="alert-dialog-overlay"
          className={computeDialogOverlayClasses()}
        />
        <Dialog.Popup
          role="alertdialog"
          data-slot="alert-dialog-content"
          data-size="default"
          className={computeDialogContentClasses('alert-dialog')}
          onKeyDown={keepTabInside}
        >
          <div
            data-slot="alert-dialog-header"
            className={computeDialogHeaderClasses('alert-dialog')}
          >
            <Dialog.Title
              data-slot="alert-dialog-title"
              className={computeDialogTitleClasses('alert-dialog')}
            >
              {text.question}
            </Dialog.Title>
            <Dialog.Description
              data-slot="alert-dialog-description"
              className={computeDialogDescriptionClasses('alert-dialog')}
            >
              {text.body}
            </Dialog.Description>
          </div>
          <QuestionFooter
            keep={text.keep}
            discard={text.discard}
            onDiscard={guard.discard}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
