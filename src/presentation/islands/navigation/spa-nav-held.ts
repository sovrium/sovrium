/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What makes a part of the page wait before it is drawn again in place, and
 * when its wait is over: the one rule the main region (`spa-nav-refresh.ts`)
 * and a part drawn alone (`spa-nav-regions.ts`) share.
 *
 * What someone is doing is never erased. A part waits while it holds unsaved
 * input, the focus of a text field or an open confirmation, and while a dialog,
 * an alert dialog or a sheet opened from it is open, typed in or not. Such an
 * overlay is drawn on the document's body, outside every part, but its island's
 * host stays where the page drew it and points at the open panel
 * (`overlays/use-host-controls.tsx`): drawing the part holding that host again
 * would unmount the island, and close the overlay. An overlay whose host is in
 * the sidebar, or in another part, holds nothing here; one opened from inside a
 * dialog has its host in the dialog's panel, and the dialog's own host holds
 * the part under both.
 */

export const DEFERRED = 'data-refresh-deferred'

/** A field whose value someone types, as opposed to a button or a box to tick. */
const TEXT_ENTRY =
  'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=hidden]),textarea,select,[contenteditable="true"],[contenteditable=""]'

/**
 * Whether a field outside any island holds a value other than the one it was
 * drawn with, in a form not saved since (`data-saved`, set once its form's
 * send was accepted: what it holds is what the server has).
 */
function changed(field: Element): boolean {
  if (field.closest('[data-island],form[data-saved]') !== null) return false
  if (field instanceof HTMLSelectElement) {
    return [...field.options].some((option) => option.selected !== option.defaultSelected)
  }
  if (field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')) {
    return field.checked !== field.defaultChecked
  }
  return (
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
    field.type !== 'hidden' &&
    field.value !== field.defaultValue
  )
}

/** What an overlay's host carries while its panel is open, and no other island's host: the panel's id. */
const CONTROLS = 'aria-controls'

/**
 * Whether `region` holds what a refresh must not erase: unsaved input (an
 * island form says so with `data-unsaved`, unless its save was just accepted,
 * `data-saved`), the focus in a text field, a destructive question the reader
 * has open (a confirm gate), or the host of an open overlay.
 */
export function held(region: Element): boolean {
  const active = document.activeElement
  const typing = active?.matches(TEXT_ENTRY) === true && active.closest('form[data-saved]') === null
  if (active !== null && region.contains(active) && typing) return true
  return (
    region.querySelector('[data-unsaved="true"]:not([data-saved])') !== null ||
    region.querySelector('[data-confirm-dialog]') !== null ||
    region.querySelector(`[data-island][${CONTROLS}]`) !== null ||
    [...region.querySelectorAll('input,textarea,select')].some(changed)
  )
}

/**
 * Mark `region` as waiting, and call `free`, once, when it holds nothing a
 * refresh must not erase: not at all when it left the page meanwhile. A question
 * or an overlay closing is no input event, so a change to what `region` holds,
 * or to the panel a host in it points at, asks again too. Returns the call that
 * stops waiting and takes the mark off.
 */
export function waitUntilFree(region: HTMLElement, free: () => void): () => void {
  const types = ['input', 'change', 'focusout'] as const
  const wait = { over: false }
  const check = (): void =>
    void setTimeout(() => {
      if (wait.over || held(region)) return
      stop()
      if (region.isConnected) free()
    }, 0)
  const changes = new MutationObserver(check)
  const stop = (): void => {
    wait.over = true
    types.forEach((type) => region.removeEventListener(type, check))
    changes.disconnect()
    region.removeAttribute(DEFERRED)
  }
  region.setAttribute(DEFERRED, 'true')
  types.forEach((type) => region.addEventListener(type, check))
  changes.observe(region, { childList: true, subtree: true, attributeFilter: [CONTROLS] })
  return stop
}
