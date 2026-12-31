/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Combobox } from '@base-ui/react/combobox'
import { useId, type ReactElement, type ReactNode } from 'react'
import {
  pickerWord,
  resolvePickerEmptyLabel,
  SEARCH_BY_ID_LABEL,
  type PickerWords,
} from '../../runtime/picker-contract'
import { ComboboxChipsField } from '../combobox/combobox-chips'
import { ComboboxPopupContent } from '../combobox/combobox-popup'
import type { ListboxCandidate } from '../option-listbox'
import type { CandidateFooter, LinkCountStrip } from './record-picker-chrome'
import type { StandalonePicker } from './use-standalone-picker'

/**
 * A `record-picker` holding several records: each linked record a chip inside
 * the search box, the matches in the combobox's own panel.
 *
 * The same Base UI Combobox, chips and panel a `combobox` with `multiple` and
 * `chips` draws, so the two read and behave alike: Backspace in the empty box
 * unlinks the last chip, a linked row stays in the list marked chosen, and the
 * panel's list is named by the picker's label. What differs is where the rows
 * come from: the server, one capped page per search (`useStandalonePicker`),
 * so the list is never filtered here (`filter={null}`).
 *
 * Loaded lazily by the picker island, so a single-link picker never fetches it;
 * the count against `maxLinked` and a refused create are drawn here too, with
 * the island's own footer and count (`chrome`), which this chunk does not
 * import: a module both import would be split into a chunk of its own, one
 * more request before the picker mounts.
 */

/** The picker's footer and count, handed over by the island that already loaded them. */
export interface PickerChrome {
  readonly CandidateFooter: typeof CandidateFooter
  readonly LinkCountStrip: typeof LinkCountStrip
}

/** Two candidates are the same record when they carry the same id. */
const sameRecord = (a: ListboxCandidate, b: ListboxCandidate): boolean => a.value === b.value

export default function RecordPickerChips({
  picker,
  label,
  displayField,
  maxLinked,
  placeholder,
  words,
  chrome,
  parts,
}: {
  readonly picker: StandalonePicker
  readonly chrome: PickerChrome
  /** The open list's part classes (`content`, `item`, `count`), resolved server-side. */
  readonly parts?: Readonly<Record<string, string>> | undefined
  /** The picker's label, which names the list and the search box. */
  readonly label: string | undefined
  readonly displayField: string | undefined
  readonly maxLinked: number | undefined
  readonly placeholder: string | undefined
  readonly words: PickerWords
}): ReactElement {
  return (
    <>
      <ChipsCombobox
        picker={picker}
        label={label}
        inputLabel={label ?? searchLabel(displayField, words)}
        placeholder={placeholder}
        words={words}
        parts={parts}
        footer={
          <chrome.CandidateFooter
            shown={picker.search.candidates.length}
            total={picker.search.total}
            hasMore={picker.search.hasMore}
            onLoadMore={picker.search.loadMore}
            words={words}
            className={parts?.['count']}
          />
        }
      />
      {picker.createError !== undefined && (
        <span
          role="alert"
          className="text-foreground text-sm"
        >
          {picker.createError}
        </span>
      )}
      {maxLinked !== undefined && (
        <chrome.LinkCountStrip
          linked={picker.linked.length}
          maxLinked={maxLinked}
          words={words}
        />
      )}
    </>
  )
}

/** What the search box is called when the picker has no label, in the page language. */
const searchLabel = (displayField: string | undefined, words: PickerWords): string =>
  displayField === undefined
    ? (words?.['recordPicker.searchById'] ?? SEARCH_BY_ID_LABEL)
    : (words?.['recordPicker.search'] ?? 'Search records')

function ChipsCombobox({
  picker,
  label,
  inputLabel,
  placeholder,
  words,
  footer,
  parts,
}: {
  readonly picker: StandalonePicker
  /** The count or the next page under the list, drawn by the island's own chrome. */
  readonly footer: ReactNode
  readonly parts: Readonly<Record<string, string>> | undefined
  readonly label: string | undefined
  readonly inputLabel: string
  readonly placeholder: string | undefined
  readonly words: PickerWords
}): ReactElement {
  const inputId = useId()
  const { search } = picker
  return (
    <Combobox.Root
      multiple
      items={picker.listed}
      value={picker.linked}
      onValueChange={(next: readonly ListboxCandidate[]) => picker.relink(next)}
      inputValue={search.term}
      onInputValueChange={(term: string) => picker.setTerm(term)}
      onOpenChange={(open: boolean) => (open ? picker.openPopup() : undefined)}
      filter={null}
      isItemEqualToValue={sameRecord}
      itemToStringLabel={(item: ListboxCandidate) => item.label}
    >
      <ComboboxChipsField
        inputId={inputId}
        name={undefined}
        label={inputLabel}
        placeholder={picker.linked.length === 0 ? (placeholder ?? '') : ''}
        inputHidden={picker.atCap}
        words={words}
      />
      <ComboboxPopupContent
        parts={parts}
        listLabel={label}
        emptyLabel={resolvePickerEmptyLabel({
          failed: search.failed,
          loading: search.loading,
          emptyLabel: pickerWord(words, 'picker.noMatchingRecords'),
          failedLabel: pickerWord(words, 'picker.loadFailed'),
          searchingLabel: pickerWord(words, 'picker.searching'),
        })}
        footer={footer}
      />
    </Combobox.Root>
  )
}
