/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which failure texts a search of the runs list may find its term in: the ones
 * the list shows, never a password it shows as `***`.
 *
 * A run is stored as it is shown, but for one an earlier version recorded, or one
 * that has not said its password: its failure text may quote what it hides. The
 * runs that may hide something and hold the term are read as the list shows them,
 * and the term is searched in what remains; the list and its counts are then read
 * with that answer, so a page and a total never tell more than the rows.
 */

import { Effect } from 'effect'
import {
  AdminAutomationsRepository,
  type AdminAutomationRunRow,
  type AdminRunsListFilters,
} from '@/application/ports/repositories/automations/admin-automations-repository'
import { maskShown, type RunMask } from '@/application/use-cases/automations/run/unsaid-run'
import { judgeOf, runMasksOf } from '@/application/use-cases/automations/run-password-view'
import type { App } from '@/domain/models/app'

/**
 * How many runs that may hide something one search reads, the newest first. An
 * older one is not found by its failure text: what was not read is never said to
 * match.
 */
const MOST_JUDGED = 1000

/** Whether the failure text of `run`, shown through `mask`, holds `term`. */
const showsTerm = (run: AdminAutomationRunRow, mask: RunMask, term: string): boolean =>
  String(maskShown(run.error, mask)).toLowerCase().includes(term.toLowerCase())

/** `filters` as the list and its counts read them, the term searched in what they show. */
export const withShownErrorsSearched = Effect.fn('admin.with-shown-errors-searched')(function* (
  app: App,
  filters: AdminRunsListFilters
) {
  if (filters.q === undefined || filters.q === '') return filters
  const { q } = filters
  const judge = yield* judgeOf(app)
  const { plain: names, since } = judge
  const asStored = { names, since, startedByNone: judge.mayHaveOpened(since?.getTime()) }
  const repo = yield* AdminAutomationsRepository
  const held = yield* repo.listAdminRuns({
    ...filters,
    errorSearch: { kind: 'judge', asStored },
    cursorBefore: undefined,
    offset: undefined,
    limit: MOST_JUDGED,
  })
  const masks = yield* runMasksOf(
    judge,
    held.map((run) => ({ run }))
  )
  const shown = held.flatMap((run, at) => (showsTerm(run, masks[at]!, q) ? [run.id] : []))
  return { ...filters, errorSearch: { kind: 'judged', asStored, shown } } as const
})
