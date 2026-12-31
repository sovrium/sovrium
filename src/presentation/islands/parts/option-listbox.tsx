/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeTableEditorLabelClasses,
  computeTableEditorListClasses,
  computeTableEditorListRowClasses,
} from '@/presentation/design/table-overlay-default-classes'
import type { ReactElement } from 'react'

/**
 * The listbox every option-picking cell editor is built from.
 *
 * Three editors need the same surface — the `multi-select` cell picks from
 * declared options, the record picker from a searched related table, the user
 * picker from the account directory — and they differ only in where the
 * candidates come from. Sharing the LIST means they cannot disagree about
 * roles, keyboard handling or dismissal, which is the drift that this whole
 * story exists to undo one level up.
 *
 * `role="listbox"` / `role="option"` are load-bearing rather than decorative:
 * they are what makes the control announce itself as a choice among candidates
 * rather than a box that happens to contain words.
 */

export interface ListboxCandidate {
  /** The value written to the column. */
  readonly value: string
  /** What the operator reads. Never an email, never a bare key. */
  readonly label: string
  /** Optional chip fill, for vocabularies whose colours the author declared. */
  readonly color?: string
  /** The server says this record has the very name typed (a picker that creates asks it). */
  readonly named?: true
}

interface OptionListboxProps {
  readonly candidates: readonly ListboxCandidate[]
  /** Values currently selected. A single-valued field carries at most one. */
  readonly selected: readonly string[]
  readonly onToggle: (value: string) => void
  /** Rendered when the candidate list is empty, so the cell is never a blank box. */
  readonly emptyLabel: string
  readonly ariaLabel: string
  readonly multiple: boolean
  /**
   * The candidate the keyboard has highlighted, in a combobox whose input
   * keeps the focus. While one is highlighted it alone is the selected option
   * of a single-valued list, as the combobox pattern announces it.
   */
  readonly activeIndex?: number
  /** Prefix of each option's id, so the combobox can point at the highlighted one. */
  readonly optionIdPrefix?: string
  /**
   * Each option's id ends with its value rather than its place, so an id read
   * before a search answers still names the same candidate after it.
   */
  readonly optionIdsByValue?: boolean
  /** The listbox's own id, for a combobox whose `aria-controls` names it. */
  readonly id?: string
  /**
   * The word said while a new search is out (« Searching… »): the list is busy
   * and the word sits under the candidates it keeps meanwhile. An empty list
   * says it in its `emptyLabel` instead.
   */
  readonly searching?: string | undefined
  /**
   * The record picker's rows: each carries `data-slot="combobox-item"`, as the
   * multiple picker's rows do, and these classes in place of its own when the
   * `item` part is styled (merged over them by the server). Absent elsewhere.
   */
  readonly itemClass?: string | undefined
}

// The row's WELL marks the selection and the weight distinguishes it from a row
// the pointer is merely over, which takes the same well on `hover:`. Both come
// from the shared editor recipe so the multi-select, the record picker and the
// user picker cannot disagree about what a chosen candidate looks like.
const optionClass = (selected: boolean): string =>
  `${computeTableEditorListRowClasses({ active: selected })} aria-selected:font-medium`

/**
 * One candidate. `highlighted` is set while the keyboard drives the list: the
 * highlight is then what the combobox announces as selected, and the check
 * stays the mark of what the field holds.
 */
function OptionRow({
  candidate,
  id,
  chosen,
  highlighted,
  cursor,
  onToggle,
  itemClass,
}: {
  readonly itemClass: string | undefined
  readonly candidate: ListboxCandidate
  readonly id: string | undefined
  readonly chosen: boolean
  readonly highlighted: boolean | undefined
  /** The keyboard's place in a multi-selectable list: drawn, never announced as selected. */
  readonly cursor: boolean
  readonly onToggle: (value: string) => void
}): ReactElement {
  const isSelected = highlighted ?? chosen
  return (
    <li
      {...(id !== undefined && { id })}
      role="option"
      aria-selected={isSelected}
      tabIndex={-1}
      {...(cursor && { 'data-highlighted': '' })}
      {...(itemClass !== undefined && { 'data-slot': 'combobox-item' })}
      className={itemClass || `${optionClass(isSelected)} data-highlighted:bg-accent`}
      onClick={() => onToggle(candidate.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        onToggle(candidate.value)
      }}
    >
      <span
        aria-hidden="true"
        className="w-3 shrink-0 text-sm"
      >
        {chosen ? '✓' : ''}
      </span>
      <span
        className="truncate"
        {...(candidate.color && {
          style: { color: candidate.color },
        })}
      >
        {candidate.label}
      </span>
    </li>
  )
}

export function OptionListbox({
  candidates,
  selected,
  onToggle,
  emptyLabel,
  ariaLabel,
  multiple,
  activeIndex = -1,
  optionIdPrefix,
  optionIdsByValue,
  id,
  searching,
  itemClass,
}: OptionListboxProps): ReactElement {
  const highlighting = !multiple && activeIndex >= 0
  return (
    <>
      <OptionList
        {...{ candidates, selected, onToggle, emptyLabel, ariaLabel, multiple, optionIdPrefix }}
        {...{ optionIdsByValue, id, itemClass }}
        cursorIndex={multiple ? activeIndex : -1}
        highlightedIndex={highlighting ? activeIndex : undefined}
        busy={searching !== undefined}
      />
      {searching !== undefined && candidates.length > 0 && (
        <p className={`${computeTableEditorLabelClasses()} px-2 py-1`}>{searching}</p>
      )}
    </>
  )
}

/** The listbox itself: its candidates, or the word for an empty list. */
function OptionList({
  candidates,
  selected,
  onToggle,
  emptyLabel,
  ariaLabel,
  multiple,
  optionIdPrefix,
  optionIdsByValue,
  id,
  highlightedIndex,
  cursorIndex,
  busy,
  itemClass,
}: Omit<OptionListboxProps, 'activeIndex' | 'searching'> & {
  readonly highlightedIndex: number | undefined
  readonly cursorIndex: number
  readonly busy: boolean
}): ReactElement {
  return (
    <ul
      {...(id !== undefined && { id })}
      role="listbox"
      aria-label={ariaLabel}
      {...(multiple && { 'aria-multiselectable': true })}
      {...(busy && { 'aria-busy': true })}
      // LAYOUT only: the surface, the border and the elevation belong to the
      // editor popover this list is rendered into, so a picker that hangs a
      // link-count strip below the list draws one box rather than two.
      className={computeTableEditorListClasses()}
    >
      {candidates.length === 0 ? (
        <li className={`${computeTableEditorLabelClasses()} px-2 py-1`}>{emptyLabel}</li>
      ) : (
        candidates.map((candidate, index) => (
          <OptionRow
            key={candidate.value}
            candidate={candidate}
            id={
              optionIdPrefix === undefined
                ? undefined
                : `${optionIdPrefix}-${optionIdsByValue === true ? candidate.value : index}`
            }
            chosen={selected.includes(candidate.value)}
            highlighted={highlightedIndex === undefined ? undefined : index === highlightedIndex}
            cursor={index === cursorIndex}
            onToggle={onToggle}
            itemClass={itemClass}
          />
        ))
      )}
    </ul>
  )
}
