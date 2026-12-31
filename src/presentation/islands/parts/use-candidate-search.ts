/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { keepPreviousData } from '@tanstack/react-query'
import { useState } from 'react'
import { useDebouncedValue } from '../hooks/use-debounced-value'
import { createRowLabel, type PickerWords } from '../runtime/picker-contract'
import { usePlannedInfiniteQuery, type PlannedReads } from '../runtime/planned-query'
import type { ListboxCandidate } from './option-listbox'
import type { CreateRelatedOutcome } from './record-candidates'

/**
 * Search state for the two pickers that fetch their candidates.
 *
 * Both the record picker and the user picker do the same thing — take a typed
 * term, ask the server for a capped page of matches, and hand a candidate list
 * to the shared listbox — so the term, the debounce, the in-flight guard and
 * the failure handling live here once rather than twice.
 *
 * The cap is applied SERVER-SIDE by both callers. A 10k-row related table is
 * handled by never fetching it: an empty term asks for the first page rather
 * than for everything, so the picker's cost does not depend on the table's size.
 *
 * Paging is built on `useInfiniteQuery` rather than a hand-rolled accumulator:
 * a new search term is a new query key, which resets to page 1 for free, and
 * "load more" is `fetchNextPage()` — fetched pages are kept and appended,
 * never replaced, which is exactly the "in place" contract the picker needs.
 */

/** How long typing settles before a request goes out. */
const SEARCH_DEBOUNCE_MS = 200

/** The first page a search asks for. */
const FIRST_PAGE = 1

/** The account directory is no table of the app: a write of the page never concerns it. */
const DIRECTORY_READS: PlannedReads = { reads: [], class: 'rows' }

/** A picker's choices are a table's records, labelled by `label`: a write patches them by id. */
export const candidateReads = (table: string, label: string | undefined): PlannedReads => ({
  reads: [table],
  class: 'rows',
  rows: { table, shape: 'candidates', label },
})

/** One page of candidates, plus whether another page exists beyond it. */
export interface CandidatePage {
  readonly candidates: readonly ListboxCandidate[]
  readonly hasMore: boolean
  /**
   * How many rows match in total, when the endpoint reports it.
   *
   * Read by the surface that can honestly SHOW a count — one that has loaded
   * every page. A total beside a partial list would be a claim about the table
   * that a paged response cannot support, and a reader who sees one assumes
   * they are looking at all of it.
   */
  readonly total?: number
}

export interface CandidateSearch {
  readonly term: string
  readonly setTerm: (next: string) => void
  readonly candidates: readonly ListboxCandidate[]
  /** Whether the term typed now is still unanswered, the pause before it is sent included. */
  readonly loading: boolean
  readonly failed: boolean
  /** Whether another page can be fetched beyond what is already shown. */
  readonly hasMore: boolean
  /** Total matching rows, when the endpoint reported one. */
  readonly total: number | undefined
  /** Fetches and appends the next page, in place. */
  readonly loadMore: () => void
  /**
   * Whether {@link candidates} answer the term typed now, rather than one typed
   * before it: a list that keeps its linked rows reads only an answer to the
   * current term, or a press on its first row could unlink what it holds.
   */
  readonly current?: boolean
}

export function useCandidateSearch(
  fetchCandidates: (term: string, page: number, signal: AbortSignal) => Promise<CandidatePage>,
  /** Re-runs the search when this changes — the endpoint or table it targets. */
  sourceKey: string,
  /** What the choices are read from: a table's records, or the account directory (no table). */
  reads: PlannedReads = DIRECTORY_READS,
  /** Whether to read yet: a picker whose list was never opened reads nothing. */
  enabled = true
): CandidateSearch {
  const [term, setTerm] = useState('')
  // The first fetch is immediate: the picker opens on a double-click, and waiting
  // out a typing debounce before showing ANY candidate would make the control look
  // empty at the moment it appears.
  const debouncedTerm = useDebouncedValue(term, SEARCH_DEBOUNCE_MS, (value) => value === '')

  const query = usePlannedInfiniteQuery({
    queryKey: ['picker-candidates', sourceKey, debouncedTerm],
    meta: reads,
    enabled,
    // The abort signal is TanStack's, and it fires when a newer key supersedes
    // this request. A superseded answer never has to be RECOGNISED and dropped:
    // it belongs to a key nothing is observing.
    queryFn: ({ pageParam, signal }) => fetchCandidates(debouncedTerm, pageParam, signal),
    initialPageParam: FIRST_PAGE,
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.hasMore ? lastPageParam + 1 : undefined,
    // Hold the current shortlist while the next term resolves, rather than
    // blanking the listbox between keystrokes.
    placeholderData: keepPreviousData,
    staleTime: Number.POSITIVE_INFINITY,
    // A failed candidate load is reported, not retried: `failed` is what stops
    // the listbox reporting "no matches" for a request that never landed, and
    // the default two retries would delay that answer by two round trips.
    retry: false,
    refetchOnWindowFocus: false,
  })

  const current = debouncedTerm === term && !query.isPlaceholderData
  const found = query.data?.pages.flatMap((page) => page.candidates) ?? []

  return {
    term,
    setTerm,
    // A record listed first for its name comes again at its own place: it is kept once.
    candidates: found.filter((row) => row === found.find(({ value }) => value === row.value)),
    loading: query.isPending || query.isFetching || !current,
    failed: query.isError,
    current,
    hasMore: query.hasNextPage,
    total: query.data?.pages.at(-1)?.total,
    loadMore: () => {
      void query.fetchNextPage()
    },
  }
}

/**
 * The key of the synthetic "create this" row.
 *
 * A control character, so it can never collide with a real record key — the
 * candidate list is keyed by primary key, and no table has an id of this shape.
 */
export const CREATE_KEY = '\0sovrium:create'

export interface PickerCreate {
  /** The candidate list, with the create row appended when one is offered. */
  readonly candidates: readonly ListboxCandidate[]
  /** The related table's own refusal, verbatim, when the last create failed. */
  readonly error: string | undefined
  /** Runs the create and reports the new key, or `undefined` on a refusal. */
  readonly run: () => Promise<string | undefined>
  /** Drops the last refusal, once the reader has moved on from the name it was about. */
  readonly forget: () => void
}

/**
 * The inline-create row a picker offers when its search did not find the name
 * typed. It sits beside {@link useCandidateSearch}, whose list it ends: when
 * creating may be offered turns on whether that search settled, was refused or
 * never landed.
 */
export function usePickerCreate(args: {
  readonly search: CandidateSearch
  /** The list the creation row ends: what the search found, unless some of it is left out. */
  readonly candidates?: readonly ListboxCandidate[]
  readonly enabled: boolean
  readonly createFromTerm?: (term: string) => Promise<CreateRelatedOutcome>
  /** The pickers' words in the page language (`picker.*`). */
  readonly words?: PickerWords
}): PickerCreate {
  const { search, candidates = search.candidates, enabled, createFromTerm } = args
  const term = search.term.trim()
  const [error, setError] = useState<string | undefined>(undefined)

  // Offered only when the search has SETTLED on nothing. A still-loading list
  // has not yet failed to match, and a failed one never searched at all, so
  // offering to create from either answers a question nobody asked. The server
  // says which record of the whole table has the name (`CandidateScope.names`),
  // and is asked again after a write; one left out of the list for being linked
  // exists too, so all the search found is looked at.
  const alreadyExists = search.candidates.some((candidate) => candidate.named)
  const offers =
    enabled &&
    createFromTerm !== undefined &&
    term !== '' &&
    !search.loading &&
    !search.failed &&
    !alreadyExists

  return {
    candidates: offers
      ? [...candidates, { value: CREATE_KEY, label: createRowLabel(term, args.words) }]
      : candidates,
    error,
    run: async () => {
      const outcome = await createFromTerm?.(term)
      if (outcome === undefined) return undefined
      // A refusal is REPORTED, never worked around: the related table's own
      // rules said no, and half-creating past them leaves an orphan row behind.
      if (!outcome.ok) {
        setError(outcome.message)
        return undefined
      }
      setError(undefined)
      return outcome.id
    },
    forget: () => setError(undefined),
  }
}
