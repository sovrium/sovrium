/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one gate every button press of the page goes through: a button that
 * carries a `confirm` asks it before anything runs, whatever its action is.
 *
 *  - An ACTION button (`data-action-type`: a fetch, an automation, a sign-out, a
 *    toast, a fill, a seek, a copy, a print…) is bound by {@link bindActionButtons},
 *    which asks before it hands the press to the action's own code. A new action
 *    type asks with no code of its own.
 *  - Any OTHER button (one that opens a page, a sheet or a dialog) is acted on by
 *    listeners this runtime does not own: the inline click enhancer, the overlay
 *    islands. {@link setupPressGate} holds the press before it reaches them, and
 *    presses the button again once the reader has said yes.
 *
 * Until this runtime has run, a button that asks is drawn disabled
 * (`data-awaits-script`), so none acts unasked, with JavaScript off included.
 */

import { delegate } from './client-event-delegate'
import { openConfirmGate, parseConfirmObjectConfig } from './confirm-gate-runtime'

/** {@link bindActionButtons}, handed to the clipboard module, which islands import too: they would carry the gate. */
export type BindActionButtons = typeof bindActionButtons

/**
 * Run a press past the confirmation its button carries, at once when it carries
 * none. What `run` returns goes back to the gate, which holds the regions of
 * the page until it settles.
 *
 * A button that opens a picker (`data-edit-select`) opens it at once: choosing
 * in it is already the reader's second step.
 */
function pressPastGate(button: HTMLButtonElement, run: () => unknown): void {
  // A button's `confirm` rides on `data-confirm-config` (object form) or
  // `data-confirm` (string form), apart from a fetch action's own `confirm`.
  const question =
    parseConfirmObjectConfig(button.getAttribute('data-confirm-config')) ??
    button.getAttribute('data-confirm')
  if (question && button.getAttribute('data-edit-select') === null)
    openConfirmGate(button, question, run)
  else run()
}

/**
 * Run `onClick` for every click on a `button[data-action-type="<type>"]`, once
 * the reader has answered the button's `confirm` when it carries one. Shared by
 * every action button setup, which differ only in their per-button click body;
 * what the body returns holds the page's regions until it settles.
 *
 * A button its read disables (`data-read-disabled`, drawn by the server and
 * toggled by `read-state.ts`) is skipped here too, so a press before any data
 * script has loaded sends nothing.
 *
 * So is one whose request is open (`data-pending`, `pending-state.ts`): it keeps
 * the keyboard focus, so a press still arrives, and would open its confirm again.
 *
 * Delegated, so a button that arrives with a refreshed region works on its first
 * click. Each caller's body opens by reading the button's own configuration
 * attribute and returning without it — see {@link delegate} for why that guard
 * is load-bearing rather than defensive.
 */
export function bindActionButtons(
  actionType: string,
  onClick: (button: HTMLButtonElement) => unknown
): void {
  delegate<HTMLButtonElement>(
    'click',
    `button[data-action-type="${actionType}"]:not([data-read-disabled],[data-pending])`,
    (button) => pressPastGate(button, () => onClick(button))
  )
}

/**
 * Ask the `confirm` of a button that is not an action button's before anything
 * else on the page hears the press, and press it again on a yes, marked as
 * answered for that one press.
 *
 * Caught on `window` as the event goes down, ahead of every listener on the
 * document, the inline click enhancer's among them.
 */
export function setupPressGate(): void {
  window.addEventListener(
    'click',
    (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>(
        'button:is([data-confirm],[data-confirm-config]):not([data-action-type],[data-confirmed])'
      )
      if (!button) return
      event.stopImmediatePropagation()
      pressPastGate(button, () => {
        button.toggleAttribute('data-confirmed')
        button.click()
        button.toggleAttribute('data-confirmed')
      })
    },
    true
  )
}
