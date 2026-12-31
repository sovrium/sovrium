/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  exactSearchCondition,
  readableSearchColumns,
  typoSearchCondition,
} from '@/domain/models/app/tables/record-search-filter-service'
import type { FilterNode, FilterStructure } from './row-level-read-helpers'
import type { App, Table } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Translate a `?q=` search term into a filter the record query can execute.
 *
 * Search has to run in the QUERY, across the whole table. A client filtering the
 * page it already holds cannot find a record that sits on a later page, and it
 * does not fail quietly: it renders "no results", telling the user data that is
 * plainly in the table does not exist. Expressing the term as a filter also
 * makes `pagination.total` the count of MATCHING rows for free, so the pager
 * stops offering pages of a result set that no longer has them.
 *
 * Field types are restricted to the text-shaped ones. A substring match against
 * a number, date or boolean column is not meaningful, and on PostgreSQL `LIKE`
 * against a non-text column is an outright error — one such column in the table
 * would turn every search into a 500. The types are the ones a page search
 * targets too (`SEARCH_TERM_FIELD_TYPES`), so both answer the same rows.
 */

export interface SearchFilterInput {
  readonly c: Context
  readonly app: App
  readonly tableName: string
  readonly userRole: string
  /** The caller's groups: a field read grant may name a group. */
  readonly userGroups: readonly string[]
  readonly table: Table | undefined
  /**
   * The second try of a search that found nothing: one typo tolerated per word
   * (`typoSearchCondition`). Absent, the exact search.
   */
  readonly secondTry?: boolean
}

/**
 * The `?q=` term this request will actually be filtered by — trimmed, with an
 * empty or whitespace-only value meaning "no search" rather than "match
 * nothing".
 *
 * Exported because TWO things must agree about it and they live in different
 * functions: the filter built below, and the `appliedQuery` the response echoes
 * back so the grid knows not to narrow the page a second time
 * (`src/domain/models/api/search-term.ts`). Deriving the term twice is how
 * they drift — a route that filtered on `'Zinc'` while reporting `'  Zinc  '`
 * would still switch the client filter off, but would be lying about which
 * question it answered.
 */
export const readSearchTerm = (c: Context): string | undefined => {
  const term = c.req.query('q')?.trim()
  return term ? term : undefined
}

/**
 * Build the `?q=` search filter, or `undefined` when the request carries no
 * search term.
 *
 * The columns searched are those the caller may read. Readability is decided
 * by the same function that shapes the response, applied to a probe record, so
 * search can never match on a value the caller would not have been shown —
 * otherwise the mere presence of a row in the results would disclose the
 * content of a field hidden from them. `shown`, when given, replaces that test
 * with a set of its own: a shared record is searched through the fields its
 * share shows unmasked, and through no other.
 *
 * With a term but no searchable column the result is an empty `or` group, which
 * the WHERE builder renders as "match nothing". That is the honest answer: there
 * is nowhere for the term to match, so returning the unfiltered table would
 * claim every row matched.
 */
export const buildSearchFilter = (
  input: SearchFilterInput,
  shown?: ReadonlySet<string>
): FilterStructure => {
  const { c, app, tableName, userRole, table } = input

  const term = readSearchTerm(c)
  if (!term) return undefined

  const caller = { role: userRole, groups: input.userGroups }
  const visible = (columns: readonly string[]): readonly string[] =>
    shown === undefined
      ? readableSearchColumns(app, tableName, caller, columns)
      : columns.filter((name) => shown.has(name))
  if (table === undefined) return { and: [{ or: [] }] }
  const search = { app, table, term, visible }
  const condition =
    input.secondTry === true ? typoSearchCondition(search) : exactSearchCondition(search)
  return condition === undefined ? undefined : { and: [condition as FilterNode] }
}

/**
 * Whether a list answer with no record earns a search's second try: it was a
 * search, and its term and table allow one. The second try is one more list
 * read, made only then: a search that found something costs nothing more.
 */
export const earnsSecondTry = (input: SearchFilterInput, total: number): boolean => {
  if (total !== 0 || input.table === undefined) return false
  const term = readSearchTerm(input.c)
  if (term === undefined) return false
  return (
    typoSearchCondition({
      app: input.app,
      table: input.table,
      term,
      visible: (columns) => columns,
    }) !== undefined
  )
}

/**
 * `first`, the exact search's answer, or — when it holds no record and earns a
 * second try — the answer of the same list read under the second try's filter
 * (`retried`, the request prepared again with one typo tolerated per word).
 */
export const withSecondTry = <
  A extends { readonly pagination?: { readonly total?: number } },
  E,
  R,
>(
  first: Effect.Effect<A, E, R>,
  retry: {
    readonly searching: SearchFilterInput
    readonly read: (filter: FilterStructure) => Effect.Effect<A, E, R>
    readonly retried: () => { readonly type: string; readonly finalFilter?: FilterStructure }
  }
): Effect.Effect<A, E, R> =>
  Effect.flatMap(first, (answer) => {
    if (!earnsSecondTry(retry.searching, answer.pagination?.total ?? -1))
      return Effect.succeed(answer)
    const again = retry.retried()
    return again.type === 'ready' ? retry.read(again.finalFilter) : Effect.succeed(answer)
  })
