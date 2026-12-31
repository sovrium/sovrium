/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, useId, type ReactElement } from 'react'
import { LinkedChips } from '../crud-form/record-picker-chrome'
import {
  CandidateFooter,
  LinkCountStrip,
  PickerSearchRow,
  ReadOnlyLinks,
} from './record-picker-chrome'
import { PickerSuggestions } from './record-picker-suggestions'
import { useStandalonePicker, type StandalonePicker } from './use-standalone-picker'
import type { PickerWords } from '../../runtime/picker-contract'
import type { ListboxCandidate } from '../option-listbox'
import type { CandidateScope } from '../record-candidates'

/** The several-link picker's chips and panel: Base UI's Combobox, fetched only when drawn. */
const RecordPickerChips = lazy(() => import('./record-picker-chips'))

/** The footer and count the chips draw, from this chunk rather than one of their own. */
const CHIPS_CHROME = { CandidateFooter, LinkCountStrip }

/**
 * `record-picker` — search another table and link the row you find.
 *
 * The UNBOUND picker. A `relationship` column dispatches to one wherever it is
 * bound; this is the same control on a page that is not a crud-form — a filter
 * bar, a console panel, a step in a wizard that writes somewhere else.
 *
 * It is not a `select`. A select resolves its options SERVER-side before render
 * and inlines them, which is why it is capped; this inlines nothing and fetches
 * one capped page per keystroke. Everything it shows came back from a search,
 * and the search is the server's: the author's `filter` travels in the request,
 * so a caller who replays that request cannot widen the candidate set past it.
 */

interface RecordPickerIslandProps {
  readonly dataSource?: {
    readonly table?: string
    readonly displayField?: string
    readonly filter?: CandidateScope['filter']
    readonly sort?: CandidateScope['sort']
    readonly pageSize?: number
  }
  readonly allowCreate?: boolean
  readonly multiple?: boolean
  readonly maxLinked?: number
  readonly placeholder?: string
  readonly readOnly?: boolean
  readonly label?: string
  /** The records it starts on (`defaultValue`), named by the server as the reader may read them. */
  readonly startingLinks?: readonly ListboxCandidate[]
  /** The picker's words in the page language (`recordPicker.*`, `picker.*`), where they differ from English. */
  readonly uiStrings?: Readonly<Record<string, string>>
  readonly className?: string
  readonly id?: string
  /** The open list's part classes (`content`, `item`, `count`), resolved server-side. */
  readonly parts?: Readonly<Record<string, string>>
}

/** The author's narrowing and paging, as the shared candidate fetch takes it. */
function scopeOf(dataSource: RecordPickerIslandProps['dataSource']): CandidateScope {
  return {
    ...(dataSource?.filter && { filter: dataSource.filter }),
    ...(dataSource?.sort && { sort: dataSource.sort }),
    ...(dataSource?.pageSize !== undefined && { pageSize: dataSource.pageSize }),
  }
}

/** What is already linked: chips to unlink from, or the unset state in words. */
function LinkedRow({
  picker,
  placeholder,
  words,
}: {
  readonly picker: StandalonePicker
  readonly placeholder: string | undefined
  readonly words: PickerWords
}): ReactElement | undefined {
  const { linked } = picker
  if (linked.length === 0) {
    return placeholder === undefined ? undefined : (
      <span className="text-muted-foreground text-sm">{placeholder}</span>
    )
  }
  return (
    <LinkedChips
      ids={linked.map((entry) => entry.value)}
      labelOfId={(key) => linked.find((entry) => entry.value === key)?.label ?? key}
      onRemove={picker.remove}
      words={words}
    />
  )
}

/**
 * The editable picker: what is linked, the search, and what it is offering.
 *
 * AT THE CAP THE SEARCH CLOSES — it is not merely disabled. An affordance that
 * accepts input and discards it is worse than one that is not there: the reader
 * types a name, sees it match, clicks, and nothing happens.
 */
function PickerBody({
  picker,
  displayField,
  maxLinked,
  placeholder,
  words,
  parts,
}: {
  readonly picker: StandalonePicker
  readonly displayField: string | undefined
  readonly maxLinked: number | undefined
  readonly placeholder: string | undefined
  readonly words: RecordPickerIslandProps['uiStrings']
  readonly parts: RecordPickerIslandProps['parts']
}): ReactElement {
  const listboxId = useId()
  const searchKey = displayField === undefined ? 'recordPicker.searchById' : 'recordPicker.search'
  return (
    <>
      <LinkedRow
        picker={picker}
        placeholder={placeholder}
        words={words}
      />
      {!picker.atCap && (
        <PickerSearchRow
          listboxId={listboxId}
          picker={picker}
          hasDisplayField={displayField !== undefined}
          searchLabel={words?.[searchKey]}
        />
      )}
      {!picker.atCap && picker.open && (
        <PickerSuggestions
          listboxId={listboxId}
          picker={picker}
          multiple={false}
          words={words}
          parts={parts}
        />
      )}
      {picker.createError !== undefined && (
        <span
          role="alert"
          className="text-foreground text-sm"
        >
          {picker.createError}
        </span>
      )}
      {maxLinked !== undefined && (
        <LinkCountStrip
          linked={picker.linked.length}
          maxLinked={maxLinked}
          words={words}
        />
      )}
    </>
  )
}

export default function RecordPickerIsland({
  dataSource,
  allowCreate,
  multiple,
  maxLinked,
  placeholder,
  readOnly,
  label,
  startingLinks,
  uiStrings,
  className,
  id,
  parts,
}: RecordPickerIslandProps): ReactElement {
  const displayField = dataSource?.displayField
  const picker = useStandalonePicker({
    table: dataSource?.table ?? '',
    displayField,
    scope: scopeOf(dataSource),
    allowCreate: allowCreate === true,
    multiple: multiple === true,
    ...{ maxLinked, words: uiStrings },
    startingLinks: startingLinks ?? [],
  })

  if (readOnly === true) {
    return (
      <ReadOnlyLinks
        id={id}
        className={className}
        label={label}
        links={picker.linked}
        placeholder={placeholder}
      />
    )
  }

  const body = { picker, displayField, maxLinked, placeholder, words: uiStrings, parts }
  return (
    <div
      id={id}
      className={`flex flex-col gap-1.5 ${className ?? ''}`}
      // The chips' own combobox opens its panel; the single-link search opens on a press anywhere.
      {...(multiple === true ? {} : { onClick: picker.openPopup })}
    >
      {label !== undefined && <span className="text-foreground text-sm font-medium">{label}</span>}
      {multiple === true ? (
        <Suspense>
          <RecordPickerChips
            {...body}
            label={label}
            chrome={CHIPS_CHROME}
          />
        </Suspense>
      ) : (
        <PickerBody {...body} />
      )}
    </div>
  )
}
