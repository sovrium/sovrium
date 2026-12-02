/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { writeWord } from './apply-write-words'
import { renderToast } from './toast'

/**
 * The « Deleted. » notice and its Undo, drawn by the page's one toast renderer
 * (`toast.ts`) under its own rule for a notice that carries an action: it has
 * no timer. It stays until the person closes it (its close button, or Escape
 * while the focus is in it), presses Undo, a later delete's notice replaces it
 * (one at a time, the newest), or the page moves to another address.
 *
 * It is a polite status and never takes the focus, so a person deleting rows
 * keeps her place. The notices sit in a landmark named « Notifications » with
 * its shortcut: Alt+T (Option+T on macOS) moves the focus to the newest
 * notice's first control, Tab reaches its other buttons. When a notice holding
 * the focus closes, the focus goes back to what held it before it entered the
 * notices, or to the page's main region; never to the document body.
 */

const UNDO_NOTICE = 'data-toast-undo'

/** Set on the notice when the delete itself moves the page (`deleted-record-exit.ts`): that move keeps it. */
const CARRIED_NOTICE = 'data-toast-carried'

/** What held the focus before it entered the notices, to give it back. */
const focusBefore: { element?: Element | undefined } = {}

/** Give the focus back as a notice holding it closes. */
function returnFocus(notice: Element): void {
  if (!notice.contains(document.activeElement)) return
  const { element } = focusBefore
  focusBefore.element = undefined
  const back =
    element?.isConnected === true && element.closest('[data-toast]') === null
      ? element
      : document.getElementById('main-content')
  if (!(back instanceof HTMLElement)) return
  if (back.id === 'main-content' && !back.hasAttribute('tabindex')) back.tabIndex = -1
  back.focus()
}

/** Close a notice, giving the focus back first when it held it. */
function closeNotice(notice: Element): void {
  returnFocus(notice)
  notice.remove()
}

/** The newest notice that holds a control, and its first control. */
const newestControl = (): HTMLElement | undefined => {
  const notices = [...document.querySelectorAll('[data-toast]')].filter(
    (notice) => notice.querySelector('button') !== null
  )
  return notices.at(-1)?.querySelector('button') ?? undefined
}

/** Alt+T, and a move to another address; installed once per document, the first time it is needed. */
function installNoticeKeys(): void {
  if (document.body.hasAttribute('data-toast-keys-bound')) return
  document.body.setAttribute('data-toast-keys-bound', 'true')
  document.addEventListener('keydown', (event) => {
    // Alt alone: AltGr (Ctrl+Alt) types a letter on some keyboards, and is left to it.
    if (!event.altKey || event.ctrlKey || event.metaKey || event.code !== 'KeyT') return
    const control = newestControl()
    if (control === undefined) return
    event.preventDefault()
    const held = document.activeElement
    if (held?.closest('[data-toast]') === null && held !== document.body) {
      focusBefore.element = held
    }
    control.focus()
  })
  document.addEventListener('sovrium:navigated', () => {
    document.querySelectorAll(`[${UNDO_NOTICE}]`).forEach((notice) => {
      if (notice.hasAttribute(CARRIED_NOTICE)) notice.removeAttribute(CARRIED_NOTICE)
      else closeNotice(notice)
    })
  })
}

/** What a notice listens to: the focus coming in, and the controls that close it. */
function watchNotice(notice: Element): void {
  notice.setAttribute(UNDO_NOTICE, '')
  notice.addEventListener('focusin', (event) => {
    const from = (event as FocusEvent).relatedTarget
    if (from instanceof Element && from.closest('[data-toast]') === null) {
      focusBefore.element = from
    }
  })
  // Before the control's own handler removes the notice: the focus goes back first.
  notice.addEventListener(
    'click',
    (event) => {
      if ((event.target as Element | null)?.closest('button')) returnFocus(notice)
    },
    true
  )
  notice.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key === 'Escape') returnFocus(notice)
  })
}

/** Name the notices' container as the landmark Alt+T reaches. */
function nameLandmark(): void {
  const container = document.querySelector('[data-sonner-toaster]')
  container?.setAttribute('role', 'region')
  container?.setAttribute('aria-label', writeWord('write.notifications'))
}

/** Show `words` with an Undo running `undo`, replacing any earlier Undo notice. */
export function showUndoNotice(words: string, undo: () => void): void {
  if (typeof document === 'undefined') return
  document.querySelectorAll(`[${UNDO_NOTICE}]`).forEach(closeNotice)
  renderToast(words, 'success', undefined, {
    retry: { label: writeWord('write.undo'), run: undo },
    decorate: watchNotice,
  })
  nameLandmark()
  installNoticeKeys()
}
