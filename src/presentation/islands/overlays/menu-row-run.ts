/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { MenuItemAction } from './menu-item-types'

/** A built-in sentence, in English and French. */
type Notice = Readonly<Record<'en' | 'fr', string>>

/** What the reloaded page tells a reader whose pick met an update of the site. */
const UPDATED_NOTICE: Notice = {
  en: 'The site was updated, so this page reloaded. Nothing was done: choose again.',
  fr: 'Le site a été mis à jour, la page a donc été rechargée. Rien n’a été fait : choisissez à nouveau.',
}

/** The same, for a sign-out: she must not read the reload as a sign-out. */
const STILL_SIGNED_IN_NOTICE: Notice = {
  en: 'The site was updated, so this page reloaded. You are still signed in: sign out again.',
  fr: 'Le site a été mis à jour, la page a donc été rechargée. Votre session est toujours ouverte : déconnectez-vous à nouveau.',
}

/** What the page says when the tab already spent its reload on an update. */
const SPENT_NOTICE: Notice = {
  en: 'The site was updated. Nothing was done: reload the page.',
  fr: 'Le site a été mis à jour. Rien n’a été fait : rechargez la page.',
}

/** A notice in the page's language: French when the page is French, English otherwise. */
const inPageLanguage = (notice: Notice): string =>
  document.documentElement.lang.split('-')[0] === 'fr' ? notice.fr : notice.en

/**
 * The carried toast's session-storage key and payload (`design/carried-toast.ts`,
 * whose reader every page inlines). Written here rather than imported: the
 * module would become a chunk of its own, one more request for every island
 * that carries a toast, and this runner's chunk is the one that just failed to
 * load, so the writer has to sit in the menu's own chunk. `menu-row-run.test.ts`
 * holds it equal to its source.
 */
export const CARRIED_TOAST = 'sovrium:flash-toast'

/** Carry a notice to the reloaded page, in its language. */
const carryNotice = (notice: Notice): void => {
  const message = inPageLanguage(notice)
  try {
    sessionStorage.setItem(
      CARRIED_TOAST,
      JSON.stringify({ message, variant: 'info', at: Date.now() })
    )
  } catch {
    // storage unavailable: the reload has no guard either, and does not happen
  }
}

/**
 * The tab's once-only reload guard, the key `runtime/stale-chunk-reload.ts`
 * spends: one key, so this reload and the islands' own share one per tab.
 * The rule is restated here rather than imported: importing it would split it
 * out of the page entry's chunk into one more request for every menu and every
 * other island that reaches it, past their chunk budgets. Held equal to its
 * source by `menu-row-run.test.ts`.
 */
export const RELOAD_GUARD = 'sovrium:stale-chunk-reload'

/**
 * Say a notice on the page itself, with no module beyond this one: the runner
 * is the code that could not load. One notice at a time, announced as an alert.
 */
const sayOnPage = (notice: Notice): void => {
  const id = 'sovrium-menu-notice'
  const note =
    document.getElementById(id) ?? document.body.appendChild(document.createElement('div'))
  note.id = id
  note.setAttribute('role', 'alert')
  note.textContent = inPageLanguage(notice)
  note.style.cssText =
    'position:fixed;left:1rem;right:1rem;bottom:1rem;z-index:2147483647;padding:.75rem 1rem;border-radius:.5rem;background:#18181b;color:#fafafa;font:14px/1.4 system-ui,sans-serif'
}

/**
 * A runner (or the code it loads) that could not load: the site was updated
 * under the open page, or the network dropped. The page reloads once per tab to
 * take the update, carrying `notice`; the pick is never replayed. The guard
 * stays for the life of the tab, so a deploy that keeps failing never costs a
 * reload per pick: once it is spent, the page says nothing was done and to
 * reload it.
 */
const recoverFromUpdate = (notice: Notice): void => {
  try {
    if (sessionStorage.getItem(RELOAD_GUARD) !== null) {
      sayOnPage(SPENT_NOTICE)
      return
    }
    sessionStorage.setItem(RELOAD_GUARD, '1')
  } catch {
    sayOnPage(SPENT_NOTICE)
    return
  }
  carryNotice(notice)
  // eslint-disable-next-line sovrium/no-document-reload -- a chunk of a previous deploy is gone: only a document load fetches the new ones (as `runtime/stale-chunk-reload.ts`)
  location.reload()
}

/**
 * Run a chosen menu row's action. The runner (`menu-item-actions.ts`, with the
 * toast, the automation press and the fetch it reaches) is loaded on the first
 * row a reader picks, not with the menu: opening a menu costs no action code,
 * and a row whose action is not run in the browser only closes the menu. A
 * runner the site no longer has, or a sign-out whose code it no longer has,
 * reloads the page (`recoverFromUpdate`).
 */
export const runMenuRow = (action: MenuItemAction | undefined, origin?: Element): void => {
  if (action === undefined) return
  const notice = action.type === 'auth' ? STILL_SIGNED_IN_NOTICE : UPDATED_NOTICE
  void import('./menu-item-actions')
    .then(({ isRunnableMenuAction, runMenuItemAction }) =>
      isRunnableMenuAction(action) ? runMenuItemAction(action, origin) : undefined
    )
    .catch(() => recoverFromUpdate(notice))
}
