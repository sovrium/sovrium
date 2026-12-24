/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a menu item DOES when it is picked, for the actions that run in the
 * browser without turning the row into something else: a `toast`, an
 * `automation` press, a `fetch` and an `auth` logout. (`navigate` makes the
 * row an anchor, drawn by its own entry.)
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
 *    button does, with the row's paper. Only a print button is pressed;
 *  - `auth` logout signs out, then follows `onSuccess.navigate` when it is a
 *    safe web address (`followAddress`) and the home page otherwise; a sign-out
 *    the server did not confirm stays on the page and says so.
 */

import { executeFetchAction } from '../runtime/action-executor'
import { pressAutomationAction } from '../runtime/automation-action-press'
import { followAddress } from '../runtime/follow-address'
import { renderToast } from '../runtime/toast'
import type { MenuItemAction } from './menu-item-types'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/** The action types a picked menu item runs here. */
const RUNNABLE_TYPES: ReadonlySet<string> = new Set(['toast', 'automation', 'fetch'])

/** True when picking an item with this action runs it in the browser. */
export function isRunnableMenuAction(action: MenuItemAction | undefined): boolean {
  if (action?.type === 'auth') return action.method === 'logout'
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

/**
 * What a sign-out row says when the server did not sign the reader out: built
 * in, in the page's language (English unless it is French).
 */
const STILL_SIGNED_IN: Readonly<Record<string, string>> = {
  en: 'You are still signed in: the sign-out did not go through. Try again.',
  fr: 'Votre session est toujours ouverte : la déconnexion n’a pas abouti. Réessayez.',
}

/**
 * Sign out, then go to `redirectTo`, only once the server said the session is
 * over. Better Auth's client answers a refusal or a server that did not answer
 * with a resolved `{ error }` (and a dropped network with a rejection): either
 * way the page stays where it is and says she is still signed in, since a page
 * that moves on reads as signed out on a shared computer. The auth client loads
 * with the pick, not with every menu that may hold the row; when it cannot load,
 * the rejection reaches the runner (`menu-row-run.ts`), which takes the update.
 */
async function signOutAndLeave(redirectTo: string): Promise<void> {
  const { authClient } = await import('../runtime/auth-client')
  const signedOut = await authClient.signOut().then(
    (result) => result.error === null || result.error === undefined,
    () => false
  )
  if (!signedOut) {
    const lang = document.documentElement.lang.split('-')[0] ?? ''
    renderToast(STILL_SIGNED_IN[lang] ?? STILL_SIGNED_IN['en'] ?? '', 'error')
    return
  }
  // Forget this browser's language choice: the next person reads the default
  localStorage.removeItem('sovrium_language')
  if (!followAddress(redirectTo)) followAddress('/')
}

/** Press the hidden page button an `openImport` or a `print` item stands for. */
const pressHiddenButton = (action: MenuItemAction | undefined): boolean =>
  pressImport(action) || pressPrint(action)

/** Run a `toast`, an `automation` or a `fetch` item, as a button on the page would. */
function runPageAction(action: MenuItemAction | undefined, origin?: Element): void {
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

/**
 * Run the action of a picked menu item (a no-op for any type not run here). A
 * sign-out answers with its promise, so a sign-out code that could not load
 * reaches the runner.
 */
export function runMenuItemAction(
  action: MenuItemAction | undefined,
  origin?: Element
): Promise<void> | void {
  if (action?.type === 'auth') return signOutAndLeave(action.onSuccess?.navigate ?? '/')
  if (!pressHiddenButton(action)) runPageAction(action, origin)
}
