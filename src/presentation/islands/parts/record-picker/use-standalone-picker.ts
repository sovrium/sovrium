/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import { isAtLinkCap, type PickerWords } from '../../runtime/picker-contract'
import { createRelatedRecord, fetchCandidatePage } from '../record-candidates'
import {
  candidateReads,
  useCandidateSearch,
  CREATE_KEY,
  usePickerCreate,
} from '../use-candidate-search'
import type { ListboxCandidate } from '../option-listbox'
import type { CandidateScope } from '../record-candidates'
import type { CandidateSearch, PickerCreate } from '../use-candidate-search'

/**
 * Everything the STANDALONE record picker knows, separated from what it draws.
 *
 * The unbound sibling of `crud-form/use-record-picker.ts`: same shared query,
 * same shared listbox, same cap arithmetic. The one real difference is where
 * the link goes. A form's picker writes a foreign KEY into a field and has to
 * resolve those keys back into labels on load; this one is not bound to a
 * column at all, so it holds the chosen CANDIDATES — label and key together —
 * and never has to look a label up.
 *
 * In the single-link picker, linked rows are removed from the offered list
 * rather than toggled in it. The several-link picker draws its chips in the
 * combobox's own field, so its list keeps a linked row, marked chosen, and a
 * second pick of it unlinks it, as in any combobox holding a set (`listed`).
 *
 * Nothing is read until the reader opens the suggestions: the records the
 * picker starts on came named with the page.
 */
export interface StandalonePicker {
  /** The records currently linked, in the order they were chosen. */
  readonly linked: readonly ListboxCandidate[]
  /** Candidate search state, shared with the grid's and the form's pickers. */
  readonly search: CandidateSearch
  /** The candidates to OFFER — the search's, minus what is already linked. */
  readonly offered: readonly ListboxCandidate[]
  /** The search's candidates, linked ones included, and the create row when one is offered. */
  readonly listed: readonly ListboxCandidate[]
  /** Whether the suggestions are showing. */
  readonly open: boolean
  /** Whether the link set has reached its declared `maxLinked` ceiling. */
  readonly atCap: boolean
  /** The related table's own refusal, verbatim, when the last create failed. */
  readonly createError: string | undefined
  readonly openPopup: () => void
  /** Close the suggestions, as Escape in the search box does. */
  readonly closePopup: () => void
  /** Type into the search box, which also opens the suggestions. */
  readonly setTerm: (term: string) => void
  /** Take a candidate, or the synthetic create row. */
  readonly choose: (key: string) => void
  /** Drop one link, from a chip's remove button. */
  readonly remove: (key: string) => void
  /** Take the whole set a combobox holding chips answers, or run its create row. */
  readonly relink: (next: readonly ListboxCandidate[]) => void
}

/**
 * The candidate search, bound to ONE table and ONE scope.
 *
 * The scope is serialized rather than passed by reference: it arrives freshly
 * built from the island's props on every render, so a reference dependency
 * would re-run the search on each one. Serializing makes the identity the
 * scope's CONTENT, which is what "the search should re-run" actually means.
 */
function useScopedSearch(
  table: string,
  displayField: string | undefined,
  scope: CandidateScope,
  enabled: boolean
): CandidateSearch {
  const scopeKey = JSON.stringify(scope)
  const fetchCandidates = useCallback(
    async (term: string, page: number, signal: AbortSignal) =>
      fetchCandidatePage({
        relatedTable: table,
        displayField,
        term,
        page,
        signal,
        scope: JSON.parse(scopeKey) as CandidateScope,
      }),
    [table, displayField, scopeKey]
  )
  return useCandidateSearch(
    fetchCandidates,
    `${table}:${displayField ?? ''}:${scopeKey}`,
    candidateReads(table, displayField),
    enabled
  )
}

/**
 * The offered list, with the inline-create row appended when one is offered.
 *
 * `table` / `displayField` arrive together or not at all: an inline create
 * needs a column for the typed text to go into, so a picker that declares no
 * display column cannot offer one — the refusal `record-picker.ts` names.
 */
function useOfferedCandidates(args: {
  readonly offered: readonly ListboxCandidate[]
  readonly search: CandidateSearch
  readonly enabled: boolean
  readonly table?: string
  readonly displayField?: string
  readonly words: PickerWords
}): PickerCreate {
  const { offered, search, enabled, table, displayField } = args
  return usePickerCreate({
    search,
    candidates: offered,
    // Offered only when the search SETTLED ON NOTHING — the reading the shared
    // hook's own doc-comment describes. A create row beside real matches asks
    // the reader to judge, at the moment they are reading a list, whether the
    // row they want is one of the ones in front of them.
    enabled,
    words: args.words,
    ...(table !== undefined &&
      displayField !== undefined && {
        createFromTerm: (term: string) =>
          createRelatedRecord({ relatedTable: table, displayField, term }),
      }),
  })
}

/**
 * The two things CHOOSING does: link a candidate, or create one and link that.
 *
 * Outside the hook because neither is stateful in its own right — both are a
 * setter and a search reset — and keeping them here leaves the hook reading as
 * the list of decisions it makes rather than as their mechanics.
 */
function linkActions(args: {
  readonly multiple: boolean
  readonly search: CandidateSearch
  readonly create: PickerCreate
  readonly setLinked: Dispatch<SetStateAction<readonly ListboxCandidate[]>>
  readonly setOpen: Dispatch<SetStateAction<boolean>>
}): { readonly link: (candidate: ListboxCandidate) => void; readonly runCreate: () => void } {
  const { multiple, search, create, setLinked, setOpen } = args
  const link = (candidate: ListboxCandidate): void => {
    setLinked((current) => (multiple ? [...current, candidate] : [candidate]))
    // A single-valued pick answers the question, so the search resets and the
    // suggestions close rather than inviting a second choice that would
    // silently replace the first.
    if (multiple) return
    search.setTerm('')
    setOpen(false)
  }
  return {
    link,
    // The term clears the moment the write STARTS, so the create row does not
    // sit there offering itself a second time while the first is in flight —
    // and `create.run()` has already closed over the term, so clearing it
    // cannot lose what the reader wrote.
    runCreate: () => {
      const label = search.term.trim()
      const pending = create.run()
      search.setTerm('')
      void pending.then((id) => {
        if (id !== undefined) link({ value: id, label })
      })
    },
  }
}

/** The several-link list: every candidate, linked ones included, then the create row. */
const listedOf = (search: CandidateSearch, create: PickerCreate): readonly ListboxCandidate[] => [
  // Only an answer to the term typed now: the last term's rows may hold a linked one.
  ...(search.current === false ? [] : search.candidates),
  ...create.candidates.filter((entry) => entry.value === CREATE_KEY),
]

/** Take the set a chips combobox answers: its create row runs, a set past the cap is refused. */
function relinkTo(
  next: readonly ListboxCandidate[],
  args: {
    readonly atCap: boolean
    readonly maxLinked: number | undefined
    readonly runCreate: () => void
    readonly setLinked: Dispatch<SetStateAction<readonly ListboxCandidate[]>>
  }
): void {
  if (next.some((entry) => entry.value === CREATE_KEY))
    return args.atCap ? undefined : args.runCreate()
  if (args.maxLinked === undefined || next.length <= args.maxLinked) args.setLinked(next)
}

interface StandalonePickerArgs {
  readonly table: string
  readonly displayField: string | undefined
  readonly scope: CandidateScope
  readonly allowCreate: boolean
  readonly multiple: boolean
  readonly maxLinked: number | undefined
  /** The records the picker starts on, named by the server. */
  readonly startingLinks: readonly ListboxCandidate[]
  /** The picker's words in the page language (`picker.*`). */
  readonly words: PickerWords
}

export function useStandalonePicker(args: StandalonePickerArgs): StandalonePicker {
  const { table, displayField, scope, allowCreate, multiple, maxLinked } = args
  const [linked, setLinked] = useState<readonly ListboxCandidate[]>(args.startingLinks)
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false) // read once opened, and from then on

  const search = useScopedSearch(table, displayField, { ...scope, names: allowCreate }, opened)

  const atCap = isAtLinkCap(maxLinked, linked.length)
  const linkedKeys = new Set(linked.map((candidate) => candidate.value))
  const offered = search.candidates.filter((candidate) => !linkedKeys.has(candidate.value))

  const create = useOfferedCandidates({
    offered,
    search,
    words: args.words,
    // A chips list keeps its linked rows: one of them is a match, not a reason to create.
    enabled: !atCap && (multiple ? search.candidates : offered).length === 0,
    ...(allowCreate && displayField !== undefined && { table, displayField }),
  })

  const { link, runCreate } = linkActions({ multiple, search, create, setLinked, setOpen })
  const openPopup = (): void => (setOpened(true), setOpen(true))

  return {
    linked,
    search,
    offered: create.candidates,
    listed: listedOf(search, create),
    open,
    atCap,
    createError: create.error,
    openPopup,
    closePopup: () => setOpen(false),
    setTerm: (term) => {
      search.setTerm(term)
      openPopup()
    },
    choose: (key) => {
      if (atCap) return
      if (key === CREATE_KEY) return runCreate()
      const candidate = create.candidates.find((entry) => entry.value === key)
      if (candidate !== undefined) link(candidate)
    },
    remove: (key) => setLinked((current) => current.filter((entry) => entry.value !== key)),
    relink: (next) => relinkTo(next, { atCap, maxLinked, runCreate, setLinked }),
  }
}
