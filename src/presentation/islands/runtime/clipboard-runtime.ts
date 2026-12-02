/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `clipboard` client action: write a value to the reader's clipboard on
 * the click, then run `onSuccess`, or `onError` when the browser refuses the
 * write (an insecure context with no clipboard, a denied permission).
 *
 * The `calendarFeed` action copies the same way, the reader's feed address the
 * press makes (`calendar-feed-runtime.ts`, a split chunk fetched on the first
 * press). The write is asked for during the press, before the address exists,
 * so a browser that allows a copy only then still takes it.
 *
 * The value reaches the button already resolved by the server, a field the
 * reader may not read resolved to empty, so this side copies text and never
 * sees a `$record.` token. The clipboard is only ever written, never read.
 */

import { runErrorOutcome, runSuccessOutcome } from './action-outcome'
import { bindActionButtons } from './client-event-delegate'
import { showToast } from './client-toast'
import { readActionConfig } from './fill-runtime'

/**
 * Write `text` to the clipboard: `true` once the browser accepted it, `false`
 * when it refused or has no clipboard to write to. Never throws.
 */
export function writeClipboard(text: string): Promise<boolean> {
  try {
    // `navigator.clipboard` is absent outside a secure context.
    const clipboard = navigator.clipboard as Clipboard | undefined
    if (clipboard === undefined) return Promise.resolve(false)
    return clipboard.writeText(text).then(
      () => true,
      () => false
    )
  } catch {
    // A synchronous refusal is a refusal like the rejected one.
    return Promise.resolve(false)
  }
}

/** Show the toast a button's `data-on-<outcome>-*` attributes declare, if any. */
function showOutcomeToast(button: Element, outcome: 'success' | 'error'): void {
  const message = button.getAttribute(`data-on-${outcome}-message`)
  if (message) {
    showToast(message, { variant: button.getAttribute(`data-on-${outcome}-variant`) ?? undefined })
  }
}

/** Run the button's `onSuccess` once its copy is written, else its `onError`. */
function finishCopy(button: HTMLButtonElement, copied: boolean): void {
  if (!copied) return runErrorOutcome(button, () => showOutcomeToast(button, 'error'))
  runSuccessOutcome(button, { toast: () => showOutcomeToast(button, 'success') })
}

/** Bind every clipboard and calendar feed button on the page, present and future. */
export function setupClipboardHandlers(): void {
  bindActionButtons('clipboard', async (button) => {
    // A grid's row action names its type too, and copies its own row's value
    // (`clipboard-row-action.ts`): only a button carrying its copy is ours.
    if (!button.hasAttribute('data-action-config')) return
    const value = readActionConfig<{ readonly value: string }>(button)?.value
    finishCopy(button, await writeClipboard(typeof value === 'string' ? value : ''))
  })
  bindActionButtons('calendarFeed', (button) => {
    // The write is asked for now, as a clipboard item whose text follows; a
    // browser with no clipboard item writes the text once the address exists.
    const address = import('./calendar-feed-runtime').then((feed) => feed.feedAddressBlob(button))
    let written: Promise<unknown>
    try {
      written = navigator.clipboard.write([new ClipboardItem({ 'text/plain': address })])
    } catch {
      written = address.then((blob) => blob.text()).then(writeClipboard)
    }
    void written.then(
      (copied) => finishCopy(button, copied !== false),
      () => finishCopy(button, false)
    )
  })
}
