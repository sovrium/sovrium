/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Set or clear the current-page mark on a SERVER-RENDERED sidebar entry, in
 * place.
 *
 * Only what differs between the resting and the current look is swapped: the
 * two attributes, and the state classes. Those are read off the navigation
 * root's `data-sidebar-marks`, which the server wrote already merged with the
 * author's `parts.link` classes (`sidebarMarkSwaps`): four lists, the current
 * and the resting look of a top-level entry, then of a nested one, told apart
 * by the entry's own `data-slot`. Swapping the DEFAULT looks instead would add
 * back a default class the author's own replaced, and repaint the author's ink
 * with the default one on the entry the mark moves to or from.
 *
 * The body-end mark script (`render/scripts/sidebar-current-mark-script.ts`)
 * carries a transcription of this function, held to it by that module's test.
 *
 * An entry that already carries the mark asked for is left alone.
 */
export function setSidebarEntryMark(anchor: HTMLAnchorElement, current: boolean): void {
  if (anchor.hasAttribute('data-active') === current) return
  const lists = (
    anchor.closest('[data-sidebar-root]')?.getAttribute('data-sidebar-marks') ?? ''
  ).split('|')
  const offset = anchor.getAttribute('data-slot') === 'sidebar-menu-sub-button' ? 2 : 0
  const classes = (index: number): readonly string[] =>
    (lists[offset + index] ?? '').split(' ').filter(Boolean)
  anchor.classList.remove(...classes(current ? 1 : 0))
  anchor.classList.add(...classes(current ? 0 : 1))
  if (current) anchor.setAttribute('aria-current', 'page')
  else anchor.removeAttribute('aria-current')
  anchor.toggleAttribute('data-active', current)
}
