/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState } from 'react'
import { isAtLinkCap, togglingIn } from '../../runtime/picker-contract'
import { fetchCandidatePage, selectionScope, type CandidateScope } from '../record-candidates'
import { candidateReads, useCandidateSearch } from '../use-candidate-search'
import { readLinkedIds, writeLinkedIds } from './record-picker-value'
import { useLinkedLabels } from './use-linked-labels'
import { usePickerKeyboard, type PickerKeyboard } from './use-picker-keyboard'
import type { CandidateSearch } from '../use-candidate-search'
import type { FieldDef } from './field-def'

/**
 * Everything the form's record picker KNOWS, separated from everything it
 * DRAWS.
 *
 * The split is not only about the `max-lines-per-function` ceiling on island
 * components. Four decisions live here that are easy to get subtly wrong and
 * worth reading in one place: what the stored value means, what the search box
 * shows when nothing is being typed, when the cap closes the popup, and what a
 * single-valued pick does that a multi-valued one does not.
 */
export interface RecordPicker {
  /** The keys the field currently links to. */
  readonly linkedIds: readonly string[]
  /** The display label for a key, falling back to the key itself. */
  readonly labelOfId: (id: string) => string
  /** Candidate search state, shared with the grid's picker. */
  readonly search: CandidateSearch
  /** Whether the popup is showing. */
  readonly open: boolean
  /** Whether the field is at its declared `maxLinked` ceiling. */
  readonly atCap: boolean
  /** What the search box displays right now. */
  readonly inputValue: string
  readonly openPopup: () => void
  readonly closePopup: () => void
  /** Type into the search box, which also opens the popup. */
  readonly setTerm: (term: string) => void
  /** Pick or unpick a candidate. */
  readonly toggle: (id: string) => void
  /** Drop one link, from a chip's remove button. */
  readonly remove: (id: string) => void
  /** The suggestion the arrow keys have highlighted, or -1. */
  readonly highlight: number
  /** The combobox keys: the arrows move the highlight, Enter picks it, Escape closes. */
  readonly onKeyDown: PickerKeyboard['onKeyDown']
}

/**
 * What the search box displays.
 *
 * A single-valued picker shows WHAT IS LINKED when it is not being searched; a
 * multi-valued one always shows the search term, because its links are the
 * chips beside it rather than text inside it.
 */
const displayedTerm = (args: {
  readonly allowMultiple: boolean
  readonly searching: boolean
  readonly term: string
  readonly linkedLabel: string
}): string => (args.allowMultiple || args.searching ? args.term : args.linkedLabel)

/**
 * Candidate search bound to one related table, through the SAME hook the grid's
 * picker uses. A field declaring no `relatedTable` searches nothing rather than
 * erroring: the control still renders, and says so.
 */
function useRelatedSearch(
  relatedTable: string | undefined,
  displayField: string | undefined,
  scope: CandidateScope
): CandidateSearch {
  // The scope by value: its identity changes on every render.
  const scopeKey = JSON.stringify(scope)
  const fetchCandidates = useCallback(
    async (term: string, page: number, signal: AbortSignal) => {
      const current = JSON.parse(scopeKey) as CandidateScope
      return relatedTable
        ? fetchCandidatePage({ relatedTable, displayField, term, page, signal, scope: current })
        : { candidates: [], hasMore: false }
    },
    [relatedTable, displayField, scopeKey]
  )
  return useCandidateSearch(
    fetchCandidates,
    `${relatedTable ?? ''}:${displayField ?? ''}:${scopeKey}`,
    candidateReads(relatedTable ?? '', displayField)
  )
}

/**
 * Pick or unpick a candidate. Single-valued: one pick answers the question, so
 * the search resets and the popup closes rather than inviting a second choice
 * that would silently replace the first.
 */
function pickerToggle(args: {
  readonly allowMultiple: boolean
  readonly linkedIds: readonly string[]
  readonly commit: (ids: readonly string[]) => void
  readonly search: CandidateSearch
  readonly setOpen: (open: boolean) => void
}): (id: string) => void {
  return (id) => {
    if (args.allowMultiple) return args.commit(togglingIn(args.linkedIds, id))
    args.commit([id])
    args.search.setTerm('')
    args.setOpen(false)
  }
}

export function useRecordPicker(args: {
  readonly field: FieldDef
  readonly value: string
  readonly onChange: (name: string, value: string) => void
  /** The form's values as typed so far: what a selection's `$record.<field>` is read from. */
  readonly values?: Readonly<Record<string, string>>
}): RecordPicker {
  const { field, value, onChange } = args
  const { relatedTable, displayField, maxLinked } = field
  const allowMultiple = field.allowMultiple === true
  const linkedIds = readLinkedIds(value, allowMultiple)

  const [open, setOpen] = useState(false)
  const scope = selectionScope(field.selection, args.values ?? {})
  const search = useRelatedSearch(relatedTable, displayField, scope)
  const labels = useLinkedLabels({
    relatedTable,
    displayField,
    linkedIds,
    candidates: search.candidates,
  })
  const labelOfId = (id: string): string => labels[id] ?? id

  const commit = (ids: readonly string[]): void =>
    onChange(field.name, writeLinkedIds(ids, allowMultiple))
  const toggle = pickerToggle({ allowMultiple, linkedIds, commit, search, setOpen })
  const keyboard = usePickerKeyboard({ open, setOpen, candidates: search.candidates, pick: toggle })

  return {
    linkedIds,
    labelOfId,
    search,
    open,
    // A cap only closes the popup once it is REACHED. Below it the picker
    // behaves exactly as an uncapped one. The inclusive boundary is shared with
    // the grid's picker and with the server-side rule.
    atCap: isAtLinkCap(maxLinked, linkedIds.length),
    inputValue: displayedTerm({
      allowMultiple,
      searching: open || search.term !== '',
      term: search.term,
      linkedLabel: linkedIds[0] === undefined ? '' : labelOfId(linkedIds[0]),
    }),
    openPopup: () => setOpen(true),
    closePopup: () => setOpen(false),
    setTerm: (term) => {
      search.setTerm(term)
      keyboard.resetHighlight()
      setOpen(true)
    },
    toggle,
    remove: (id) => commit(linkedIds.filter((entry) => entry !== id)),
    highlight: keyboard.highlight,
    onKeyDown: keyboard.onKeyDown,
  }
}
