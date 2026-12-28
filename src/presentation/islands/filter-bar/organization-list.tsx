/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useMemo, type KeyboardEvent, type ReactElement } from 'react'
import { ERASED_ORGANIZATIONS } from '@/domain/models/app/auth/erased-organizations-service'
import { useDebouncedValue } from '../hooks/use-debounced-value'
import { SuggestionsPopup } from '../parts/crud-form/record-picker-chrome'
import { CANDIDATE_LIMIT } from '../parts/record-candidates'
import { useCandidateSearch, type CandidatePage } from '../parts/use-candidate-search'
import { readAddress } from '../runtime/island-read'
import { useListHighlight } from './use-list-highlight'
import type { ListboxCandidate } from '../parts/option-listbox'
import type { KeptOrganization, OrganizationWords } from './organization-choice'

/**
 * The list under the search of the choice of an organisation: every one, those
 * whose name holds what is typed, and the erased ones together. Its own chunk,
 * fetched as the choice is about to open.
 *
 * The server searches the names and answers a first window of them: an app may
 * serve thousands of customers, and the reader types to find one.
 */

/** How long typing settles before a search goes out. */
const SETTLE_MS = 200

interface AnsweredOrganization {
  readonly id: string
  readonly name: string | null
}

/** The first organisations whose name holds `term`; an erased one has no name to list. */
const readOrganizations =
  (term: string) =>
  async (_term: string, _page: number, signal: AbortSignal): Promise<CandidatePage> => {
    const query = new URLSearchParams({
      limit: String(CANDIDATE_LIMIT),
      ...(term && { search: term }),
    })
    const response = await readAddress(`/api/admin/organizations?${query}`, { signal })
    if (!response.ok) throw new Error(`Failed to load the organisations: ${response.status}`)
    const { organizations } = (await response.json()) as {
      readonly organizations: readonly AnsweredOrganization[]
    }
    const candidates = organizations.flatMap(({ id, name }) =>
      name === null ? [] : [{ value: id, label: name }]
    )
    return { candidates, hasMore: false }
  }

const holds = (label: string, term: string): boolean =>
  label.toLocaleLowerCase().includes(term.toLocaleLowerCase())

/** A choice that is no organisation, listed while its words hold what is typed. */
const fixedChoice = (value: string, label: string, term: string): readonly ListboxCandidate[] =>
  holds(label, term) ? [{ value, label }] : []

export interface OrganizationListProps {
  /** What the search box holds. */
  readonly term: string
  readonly kept: string
  readonly words: OrganizationWords
  readonly listId: string
  readonly onPick: (kept: KeptOrganization) => void
  /** Hands the box, which keeps the focus, the keys that move through the list. */
  readonly listen: (onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void) => void
  /** Tells the box which option the keys reached. */
  readonly onReached: (option: string | undefined) => void
  /** Told each time the list changes height. */
  readonly onDrawn: () => void
}

export default function OrganizationList({
  term,
  kept,
  words,
  listId,
  onPick,
  listen,
  onReached,
  onDrawn,
}: OrganizationListProps): ReactElement {
  const typed = term.trim()
  const settled = useDebouncedValue(typed, SETTLE_MS, (value) => value === '')
  const read = useMemo(() => readOrganizations(settled), [settled])
  const search = useCandidateSearch(read, `organizations:${settled}`)
  const candidates = useMemo(
    () => [
      ...fixedChoice('', words.all, typed),
      ...search.candidates,
      ...fixedChoice(ERASED_ORGANIZATIONS, words.nameErased, typed),
    ],
    [search.candidates, typed, words]
  )
  const listed = useMemo(() => ({ ...search, candidates }), [search, candidates])
  const selected = useMemo(() => [kept], [kept])
  const pickerWords = useMemo(
    () => ({
      'picker.searching': words.searching,
      'picker.noMatchingRecords': words.noMatch,
      'picker.loadFailed': words.failed,
    }),
    [words]
  )
  const pick = useCallback(
    (id: string): void => {
      const chosen = candidates.find((candidate) => candidate.value === id)
      if (chosen !== undefined) onPick({ id, name: chosen.label })
    },
    [candidates, onPick]
  )
  const { highlight, reset, onKeyDown } = useListHighlight(candidates, pick)
  useEffect(() => listen(onKeyDown), [listen, onKeyDown])
  useEffect(reset, [reset, term])
  useEffect(
    () => onReached(highlight < 0 ? undefined : `${listId}-option-${highlight}`),
    [onReached, highlight, listId]
  )
  useEffect(onDrawn, [onDrawn, candidates.length])
  return (
    <SuggestionsPopup
      id={listId}
      search={listed}
      selected={selected}
      multiple={false}
      onToggle={pick}
      words={pickerWords}
      activeIndex={highlight}
    />
  )
}
