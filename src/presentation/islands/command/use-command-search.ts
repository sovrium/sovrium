/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useDebouncedValue } from '../hooks/use-debounced-value'
import { READ_ONCE_QUERY_OPTIONS } from '../runtime/query-client'
import { fetchCommandMatches, MIN_QUERY_LENGTH, type CommandMatch } from './command-actions-data'
import { fetchAdminSearch, type AdminSearchGroup } from './command-search-data'

/**
 * The palette's behaviour: the open intent it answers, and the debounced
 * searches it runs, against a declared endpoint or the built-in one.
 */

/** Debounce window (ms) before a query change fires the search request. */
const DEBOUNCE_MS = 200

/**
 * Subscribe to the palette open intent. The `⌘K` / `Ctrl+K` shortcut and any
 * `[data-command-palette-trigger]` are captured EARLY by the synchronous head
 * script (`COMMAND_PALETTE_CAPTURE_SCRIPT`), which dispatches a
 * `sovrium:open-command-palette` event AND sets `window.__sovriumOpenCommandPalette`
 * — so an open intent that landed before this island mounted is not lost. This
 * hook replays a pending flag on mount and subscribes to the live event after.
 */
export function useOpenIntent(open: () => void): void {
  useEffect(() => {
    const flagWindow = window as { __sovriumOpenCommandPalette?: boolean }
    if (flagWindow.__sovriumOpenCommandPalette) {
      flagWindow.__sovriumOpenCommandPalette = false
      open()
    }
    const handler = (): void => open()
    document.addEventListener('sovrium:open-command-palette', handler)
    return () => document.removeEventListener('sovrium:open-command-palette', handler)
  }, [open])
}

/** The debounced global-search state: groups + loading flag, keyed to the query. */
export interface SearchState {
  readonly groups: ReadonlyArray<AdminSearchGroup>
  readonly loading: boolean
  /** The trimmed query the current `groups` correspond to ('' = no search yet). */
  readonly resolvedQuery: string
}

/**
 * Where the SEARCH mode is: nothing typed, a query in flight, or the answer for
 * the query typed shown (results, or the no-results line). The list carries it
 * as `data-search-state`, beside `aria-busy` while searching, because the
 * searching hint and the no-results line share one `status` element and a
 * reader of the DOM could not tell a settled "No results" from a pending one.
 */
/** The search phase for `query` against the current search state. */
export const searchPhaseOf = (
  query: string,
  search: SearchState
): 'idle' | 'searching' | 'settled' => {
  const trimmed = query.trim()
  if (trimmed.length === 0) return 'idle'
  return search.loading || search.resolvedQuery !== trimmed ? 'searching' : 'settled'
}

/**
 * Run the debounced global search for `query`. A blank query resets to the empty
 * prompt without a request; a non-blank query sets `loading`, waits the debounce,
 * fetches, and stores the flattened groups.
 */
export function useAdminSearch(query: string, endpoint: string): SearchState {
  const trimmed = query.trim()
  // The debounce sits on the VALUE, so it lands on the query KEY: a superseded
  // keystroke never has a key of its own, so its answer has no observer to
  // reach and no request-id bookkeeping is needed. A blank query publishes immediately — it makes no request, and
  // waiting out 200 ms to clear the panel would leave results under an empty box.
  const debounced = useDebouncedValue(trimmed, DEBOUNCE_MS, (value) => value.length === 0)
  const enabled = debounced.length > 0

  // A refused search resolves `null` and reads as no results, which is what
  // `response?.groups ?? []` did. It is not an error state: the palette has no
  // way to report one, and retrying would be a request the old hook never made.
  const { data } = useQuery({
    queryKey: ['admin-search', endpoint, debounced],
    queryFn: async ({ signal }) => (await fetchAdminSearch(debounced, endpoint, signal)) ?? null,
    enabled,
    ...READ_ONCE_QUERY_OPTIONS,
  })

  if (!enabled) return { groups: [], loading: false, resolvedQuery: '' }
  // `loading` is raised from the KEYSTROKE, not from the request — the box
  // showed a spinner through the debounce window too. `PaletteBody` renders that
  // spinner whenever `resolvedQuery` trails the box, so the groups carried
  // alongside it are never read; reporting an empty list here keeps the state
  // honest about what has actually resolved.
  if (data === undefined || debounced !== trimmed) {
    return { groups: [], loading: true, resolvedQuery: '' }
  }
  return { groups: data?.groups ?? [], loading: false, resolvedQuery: debounced }
}

/**
 * The built-in palette's record and page matches for `query`, debounced like
 * the endpoint search. Below {@link MIN_QUERY_LENGTH} no request is made: the
 * server answers nothing for so short a query, and the first keystroke of every
 * search is exactly the traffic worth not sending.
 */
export function useCommandMatches(query: string): readonly CommandMatch[] | undefined {
  const trimmed = query.trim()
  const debounced = useDebouncedValue(trimmed, DEBOUNCE_MS, (value) => value.length === 0)
  const enabled = debounced.length >= MIN_QUERY_LENGTH
  const { data } = useQuery({
    queryKey: ['command-search', debounced],
    queryFn: ({ signal }) => fetchCommandMatches(debounced, signal),
    enabled,
    ...READ_ONCE_QUERY_OPTIONS,
  })
  return enabled ? data : undefined
}
