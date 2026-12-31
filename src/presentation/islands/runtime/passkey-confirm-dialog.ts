/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  joinPartButtonClasses,
  PART_BUTTON_OUTLINE,
  PART_BUTTON_SM,
} from '@/presentation/design/button-variant-classes'
import {
  computeDialogDescriptionClasses,
  computeDialogTitleClasses,
  NATIVE_ALERT_DIALOG_CONTENT,
  NATIVE_ALERT_DIALOG_FOOTER,
  NATIVE_ALERT_DIALOG_HEADER,
} from '@/presentation/design/dialog-default-classes'
import { PASSKEY_NEEDED, type PasskeyAskWords } from '@/presentation/design/passkey-ask-words'
import { createGateButton } from './confirm-gate-runtime'
import { settleErrorStatus } from './fetch-action-effects'
import { makeElement } from './make-element'
import { confirmWithPasskey } from './passkey-ceremony'
import { withPending } from './pending-control'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/**
 * The acts that may ask an administrator for her passkey again before they end
 * something for good: they are sent from here, and the dialog that asks is
 * drawn here, without React. Loaded by the press of a button marked for it
 * (`passkey-ask-stamp.ts`) and by nothing else. The dialog stands on the page
 * itself, in no part of it, so a part drawn again never takes it away; it goes
 * with the page when another one is opened in its place.
 */

const TITLE_ID = 'passkey-title'
const TEXT_ID = 'passkey-text'

/** What it asks for, what her computer is about to do and, under them, that it `failed`. */
const headerOf = (words: PasskeyAskWords, failed: HTMLElement): HTMLElement =>
  makeElement(
    'div',
    { class: NATIVE_ALERT_DIALOG_HEADER },
    makeElement(
      'h2',
      { id: TITLE_ID, class: computeDialogTitleClasses('alert-dialog') },
      words.title
    ),
    makeElement(
      'p',
      { id: TEXT_ID, class: computeDialogDescriptionClasses('alert-dialog') },
      `${words.text} ${words.device}`
    ),
    failed
  )

/** Say in `line` that it failed, as an alert; or, with nothing to say, clear it. */
const tell = (line: HTMLElement, said: string): void => {
  if (said === '') line.removeAttribute('role')
  else line.setAttribute('role', 'alert')
  line.replaceChildren(said)
}

/** The page she is on: its address, less the place on it. */
const pageNow = (): string => location.pathname + location.search

/**
 * Close `dialog` once she leaves the page it opens on, by her browser's Back or in place, and
 * however it closes, take it away and tell her device to stop `asking`. A page
 * drawn again in place is announced as a move too: only another address is one.
 */
const closeWithPage = (dialog: HTMLDialogElement, asking: AbortController): void => {
  const page = pageNow()
  const moved = (): void => {
    if (pageNow() !== page) dialog.close()
  }
  dialog.addEventListener('close', () => {
    asking.abort()
    dialog.remove()
  })
  // `asking` is its own options: they hold its signal, which ends both.
  document.addEventListener('sovrium:navigated', moved, asking)
  addEventListener('popstate', moved, asking)
}

/**
 * Open it. Confirmed, it closes and `again` sends the act she asked for;
 * declined, or its page left, it closes, her device is no longer asked and
 * nothing more is said; not confirmed by her device, it stays, says so, and
 * may be answered again.
 */
function openPasskeyDialog(raw: string, again: () => void): void {
  const words = JSON.parse(raw) as PasskeyAskWords
  const asking = new AbortController()
  const failed = makeElement('p', { class: 'mt-2.5 text-sm text-destructive empty:hidden' })
  const attempt = (): Promise<void> => {
    tell(failed, '')
    // Closed meanwhile, she declined or left: whatever her device answered, nothing follows.
    return confirmWithPasskey(asking.signal).then(
      () => {
        if (!dialog.open) return
        dialog.close()
        again()
      },
      () => {
        if (dialog.open) tell(failed, words.failed)
      }
    )
  }
  const use = createGateButton({
    label: words.use,
    className: words.primary,
    onClick: () => void withPending(use, {}, attempt),
  })
  const cancel = createGateButton({
    label: words.cancel,
    className: joinPartButtonClasses(PART_BUTTON_OUTLINE, PART_BUTTON_SM),
    onClick: () => dialog.close(),
  })
  const dialog = makeElement(
    'dialog',
    {
      role: 'alertdialog',
      'aria-labelledby': TITLE_ID,
      'aria-describedby': TEXT_ID,
      class: NATIVE_ALERT_DIALOG_CONTENT,
    },
    headerOf(words, failed),
    makeElement('div', { class: NATIVE_ALERT_DIALOG_FOOTER }, cancel, use)
  )
  closeWithPage(dialog, asking)
  document.body.append(dialog)
  dialog.showModal()
}

/** The part of an answer read here. */
interface Answer {
  readonly ok: boolean
  readonly body?: unknown
}

/**
 * Send the act. Refused until she uses her passkey, it is a question and no
 * failure: the dialog asks, nothing else is said, and `undefined` is answered.
 * So the act's `onError.status` alert is written here, once the answer was
 * judged, and one the last attempt left is cleared as this one starts.
 */
export async function sendWithPasskey<Sent extends Answer>(
  words: string,
  action: FetchAction,
  send: (request: FetchAction) => Promise<Sent | undefined>,
  again: () => void
): Promise<Sent | undefined> {
  const { onError: _alert, ...request } = action
  const page = pageNow()
  settleErrorStatus(action, { ok: true }, again)
  const sent = await send(request)
  if (sent === undefined) return undefined
  const { reason } = (sent.body ?? {}) as { readonly reason?: unknown }
  if (!sent.ok && reason === PASSKEY_NEEDED) {
    // Refused once she left: there is nobody on that page to ask.
    if (page === pageNow()) openPasskeyDialog(words, again)
    return undefined
  }
  settleErrorStatus(action, sent, again)
  return sent
}
