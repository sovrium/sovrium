/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeFormControlClasses } from '@/presentation/design/form-layout-classes'
import { RECORD_PICKER_COUNT_CLASSES } from '@/presentation/design/record-picker-default-classes'
import {
  SEARCH_BY_ID_LABEL,
  candidateCountLabel,
  linkCountLabel,
  type PickerWords,
  loadMoreCountLabel,
} from '../../runtime/picker-contract'
import type { ListboxCandidate } from '../option-listbox'
import type { StandalonePicker } from './use-standalone-picker'
import type { ReactElement } from 'react'

/** The longest term a picker sends: the 500 characters a records list accepts for `q`. */
const PICKER_TERM_MAX_LENGTH = 500

/**
 * The parts of the standalone record picker that hold no state.
 *
 * Split out of `record-picker-island.tsx` so that island file stays under the
 * per-island `max-lines` cap — the same
 * split, for the same reason, as the form picker's own chrome module.
 */

/** The canonical input surface, shared with the other form controls. */
const CONTROL_CLASS = computeFormControlClasses()

/**
 * The search box, and the sentence that says what is being searched.
 *
 * `role="combobox"` rather than a text input with a list beside it: that role
 * is what makes the control announce itself as a choice among candidates.
 *
 * The "Search by id" line is not decoration. A picker whose author declared no
 * display column has to search by something, and guessing a column would work
 * on the table in front of them and fail silently on the next one — so it says
 * what it is doing and the reader can fix the config or use the id.
 */
export function PickerSearchRow({
  listboxId,
  picker,
  hasDisplayField,
  searchLabel,
}: {
  readonly listboxId: string
  /** The term, the open state, and opening and closing (Escape) the suggestions. */
  readonly picker: Pick<
    StandalonePicker,
    'search' | 'open' | 'setTerm' | 'openPopup' | 'closePopup'
  >
  readonly hasDisplayField: boolean
  /** The search's name in the page language, when it differs from the English below. */
  readonly searchLabel?: string | undefined
}): ReactElement {
  return (
    <>
      <input
        type="text"
        role="combobox"
        aria-expanded={picker.open}
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-label={searchLabel ?? (hasDisplayField ? 'Search records' : SEARCH_BY_ID_LABEL)}
        autoComplete="off"
        value={picker.search.term}
        maxLength={PICKER_TERM_MAX_LENGTH}
        className={`${CONTROL_CLASS} w-full`}
        onChange={(event) => picker.setTerm(event.target.value)}
        onFocus={picker.openPopup}
        onKeyDown={(event) => event.key === 'Escape' && picker.closePopup()}
      />
      {!hasDisplayField && (
        <span className="text-muted-foreground text-sm">{searchLabel ?? SEARCH_BY_ID_LABEL}</span>
      )}
    </>
  )
}

/**
 * What sits under the suggestions: the next page, or how many there were.
 *
 * The two are mutually exclusive by construction, and that IS the rule. While a
 * page is outstanding the list says there are more; only once it is complete
 * can it report a total, because a count over a paged result is a claim about
 * the table the response cannot support — and a reader who sees a total assumes
 * they are looking at all of it.
 */
export function CandidateFooter({
  shown,
  total,
  hasMore,
  onLoadMore,
  words,
  className,
}: {
  /** The `count` part of `design.components.record-picker`. */
  readonly className?: string | undefined
  readonly shown: number
  readonly total: number | undefined
  readonly hasMore: boolean
  readonly onLoadMore: () => void
  /** The picker's words in the page language (`picker.*`), where they differ from English. */
  readonly words?: PickerWords
}): ReactElement | undefined {
  if (hasMore) {
    const remaining = total === undefined ? undefined : Math.max(total - shown, 1)
    return (
      <button
        type="button"
        // The pointer-down default is prevented so the combobox's own blur does
        // not close the suggestions before the click lands on this button.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onLoadMore}
        className="border-border bg-card text-muted-foreground hover:bg-muted -mt-px w-full border-x border-b py-1 text-center text-sm"
      >
        {loadMoreCountLabel(remaining ?? shown, words)}
      </button>
    )
  }
  if (total === undefined) return undefined
  return (
    <span
      data-slot="record-picker-count"
      className={className ?? RECORD_PICKER_COUNT_CLASSES}
    >
      {candidateCountLabel(shown, total, words)}
    </span>
  )
}

/** "N of N linked" — shown whenever the picker declares a ceiling. */
export function LinkCountStrip({
  linked,
  maxLinked,
  words,
}: {
  readonly linked: number
  readonly maxLinked: number
  readonly words?: PickerWords
}): ReactElement {
  return (
    <span className="text-muted-foreground text-sm">
      {linkCountLabel(linked, maxLinked, words)}
    </span>
  )
}

/**
 * The read-only rendering: NOT a combobox.
 *
 * A control that cannot be opened must not announce itself as one, and the
 * reader sees the resolved display values rather than the keys behind them.
 */
export function ReadOnlyLinks({
  id,
  className,
  label,
  links,
  placeholder,
}: {
  readonly id?: string
  readonly className?: string
  readonly label?: string
  readonly links: readonly ListboxCandidate[]
  readonly placeholder?: string
}): ReactElement {
  return (
    <div
      id={id}
      className={className}
    >
      {label !== undefined && <span className="text-foreground text-sm font-medium">{label}</span>}
      <span className="text-foreground text-sm">
        {links.length === 0 ? (placeholder ?? '') : links.map((link) => link.label).join(', ')}
      </span>
    </div>
  )
}
