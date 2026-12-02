/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a menu item DOES when it is picked, for the actions that run in the
 * browser without turning the row into something else: a `toast`, an
 * `automation` press and a `fetch`. (`navigate` makes the row an anchor and
 * `auth` logout signs out; both are drawn by their own entries.)
 *
 * Each runs through the same contract a button on the page speaks:
 *
 *  - `toast` raises the shared toast, with its variant and duration;
 *  - `automation` posts to the page-press road
 *    (`/api/automations/:name/form-action`) — the road a page button takes,
 *    judged by the same page gate — and reads the run's outcome from the body
 *    when the item awaits it: `onSuccess` unless the run failed, `onError` when
 *    it did; a refused or unreachable press shows `onError` in either mode;
 *    an accepted one then follows `onSuccess.navigate`; an awaited run still
 *    going past the request follows nothing (`automation-action-press.ts`);
 *  - `fetch` goes through the shared `executeFetchAction`, so its envelope,
 *    confirm gate, `status`/`refetch` effects and toasts behave as a fetch
 *    button's do;
 *  - `openImport` (an `action`, not a `type`) presses the hidden Import button
 *    the page carries for its table (`action.trigger`, `withMenuImportButtons`),
 *    so the table's import opens and writes through the button's own island;
 *  - `print` presses the hidden print button the page carries for the row
 *    (`action.trigger`, `menu-print-buttons.ts`), so the page prints as a print
 *    button does, with the row's paper. Only a print button is pressed.
 */

import { executeFetchAction } from '../runtime/action-executor'
import { pressAutomationAction } from '../runtime/automation-action-press'
import { renderToast } from '../runtime/toast'
import type { MenuItemAction } from './menu-item-types'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/** The action types a picked menu item runs here. */
const RUNNABLE_TYPES: ReadonlySet<string> = new Set(['toast', 'automation', 'fetch'])

/** True when picking an item with this action runs it in the browser. */
export function isRunnableMenuAction(action: MenuItemAction | undefined): boolean {
  if (action?.action === 'openImport' || action?.type === 'print')
    return action.trigger !== undefined
  return action?.type !== undefined && RUNNABLE_TYPES.has(action.type)
}

/** Press the hidden Import button an `openImport` item stands for; false for any other item. */
function pressImport(action: MenuItemAction | undefined): boolean {
  if (action?.action !== 'openImport' || action.trigger === undefined) return false
  document.getElementById(action.trigger)?.click()
  return true
}

/** Press the hidden print button a `print` item stands for; nothing else is ever pressed. */
function pressPrint(action: MenuItemAction | undefined): boolean {
  if (action?.type !== 'print' || action.trigger === undefined) return false
  const button = document.getElementById(action.trigger)
  if (button instanceof HTMLButtonElement && button.dataset.actionType === 'print') button.click()
  return true
}

/** Press the hidden page button an `openImport` or a `print` item stands for, if it is one. */
const pressHiddenButton = (action: MenuItemAction | undefined): boolean =>
  pressImport(action) || pressPrint(action)

/** Run the action of a picked menu item (a no-op for any type not run here). */
export function runMenuItemAction(action: MenuItemAction | undefined, origin?: Element): void {
  if (pressHiddenButton(action)) return
  if (action?.type === 'toast' && action.message !== undefined) {
    renderToast(action.message, action.variant, action.duration)
    return
  }
  if (action?.type === 'automation') {
    void pressAutomationAction(action, { toastAhead: true, origin })
    return
  }
  if (action?.type === 'fetch') {
    void executeFetchAction(action as FetchAction, {
      renderToast: (message, variant) => renderToast(message, variant),
      ...(origin === undefined ? {} : { origin }),
    })
  }
}
