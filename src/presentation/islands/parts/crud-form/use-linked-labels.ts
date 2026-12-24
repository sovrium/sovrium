/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useState } from 'react'
import { usePlannedQuery } from '../../runtime/planned-query'
import { fetchLinkedLabels } from '../record-candidates'
import type { ListboxCandidate } from '../option-listbox'

/**
 * Resolve the ids a `relationship` field currently links to into the labels a
 * reader can actually read.
 *
 * A form seeded from an existing record holds foreign KEYS. Rendering those is
 * the defect this whole picker exists to fix — a read-only "Company" field
 * showing `1` tells the reader nothing, and a search box pre-filled with `1`
 * tells them something false.
 *
 * Two sources feed the same map, in this order:
 *
 *   1. **Candidates already on screen.** A row the search just returned carries
 *      its own label, so selecting it must never cost a second request.
 *   2. **A lookup for whatever is left.** Only ids no candidate has explained
 *      are fetched, and the fetch is keyed on exactly those ids.
 *
 * The lookup is keyed on the JOINED unresolved ids rather than on the array, so
 * a re-render that produces an equal-but-new array does not cancel the request
 * it just issued and start it again — the shape that turns a resolved label
 * into a permanent spinner.
 */
export function useLinkedLabels(args: {
  readonly relatedTable: string | undefined
  readonly displayField: string | undefined
  readonly linkedIds: readonly string[]
  readonly candidates: readonly ListboxCandidate[]
}): Readonly<Record<string, string>> {
  const { relatedTable, displayField, linkedIds, candidates } = args
  const [fetched, setFetched] = useState<Readonly<Record<string, string>>>({})

  const fromCandidates = Object.fromEntries(candidates.map((c) => [c.value, c.label]))
  const known: Readonly<Record<string, string>> = { ...fetched, ...fromCandidates }
  const unresolved = linkedIds.filter((id) => known[id] === undefined)
  const unresolvedKey = unresolved.join(',')

  // The lookup is a planned read keyed on exactly the ids no candidate has
  // explained; a label it answers is kept once the id stops being unresolved,
  // which changes the key and would otherwise drop it.
  const lookup = usePlannedQuery({
    queryKey: ['linked-labels', relatedTable, displayField, unresolvedKey],
    enabled: Boolean(relatedTable) && unresolvedKey !== '',
    queryFn: ({ signal }) =>
      fetchLinkedLabels({
        relatedTable: relatedTable ?? '',
        displayField,
        ids: unresolvedKey.split(','),
        signal,
      }),
    // Read once per set of ids, as before: no write of the page reads it again.
    meta: { reads: [], class: 'derived' },
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const answered = lookup.data
  useEffect(() => {
    if (answered === undefined) return
    setFetched((prev) => ({
      ...prev,
      ...Object.fromEntries(answered.map((c) => [c.value, c.label])),
    }))
  }, [answered])

  return known
}
