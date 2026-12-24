/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record picker's own classes for the three elements its design entry
 * styles (`content`, `item`, `count`), single or multiple, so the server can
 * merge an author's part over them and hand the island one finished string.
 *
 * The single picker's row is the editor list row, its selection read from the
 * row's own `aria-selected` so one string serves a chosen row and any other.
 */

import { computeComboboxItemClasses, computeComboboxPopupClasses } from './select-default-classes'
import { computeTableEditorListRowClasses } from './table-overlay-default-classes'

/** The « N of M » line under the open list. */
export const RECORD_PICKER_COUNT_CLASSES = 'text-muted-foreground block py-1 text-sm'

/** A row of the single picker's list, as `option-listbox.tsx` draws it with no entry. */
const singleRowClasses = (): string =>
  `${computeTableEditorListRowClasses()} aria-selected:bg-muted aria-selected:font-medium data-highlighted:bg-accent`

/**
 * The picker's own classes for one styled part: what an author's class in
 * that part merges over. The single picker's list panel has none of its own.
 *
 * @param part - `content`, `item` or `count`.
 * @param multiple - Whether the picker takes several records (a combobox with chips).
 * @returns The class list the part's author classes are laid on.
 */
export const recordPickerPartRecipe = (
  part: 'content' | 'item' | 'count',
  multiple: boolean
): string => {
  if (part === 'count') return RECORD_PICKER_COUNT_CLASSES
  if (part === 'item') return multiple ? computeComboboxItemClasses() : singleRowClasses()
  return multiple ? computeComboboxPopupClasses() : ''
}
