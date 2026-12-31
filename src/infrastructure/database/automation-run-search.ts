/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `?q=` predicate of the runs list: the term occurs in the automation NAME
 * or in the run's failure `error` text, as the list shows that text.
 *
 * `error` is the reason this search exists at all: it is the one column that
 * answers "which runs blew up on ECONNREFUSED", and the run-history grid shows it
 * in NO cell, so a filter over the visible cells cannot reach it.
 *
 * Deliberately excluded: `status` (it has `?status` AND a combobox), `createdAt`
 * and `startedAt` (bounded by `?from` / `?to`), `triggerData` (an unbounded JSON
 * blob whose text form differs per dialect) and `id` (addressed exactly by the
 * detail endpoint).
 *
 * The failure text of a run that opens accounts may hold what the list shows as
 * `***`; {@link RunErrorSearch} says which of those texts the term may be found in.
 */

import { and, gte, inArray, not, or, sql, type Column, type SQL } from 'drizzle-orm'
import {
  containsInsensitive,
  searchAnyColumn,
} from '@/infrastructure/database/sql/dialect-sql-helpers'
import type {
  RunErrorSearch,
  RunsShownAsStored,
} from '@/application/ports/repositories/automations/admin-automations-repository'

/** The columns the predicate reads, of the dialect in use. */
interface SearchedColumns {
  readonly automationName: Column
  readonly error: Column
  readonly id: Column
  readonly createdAt: Column
  /** The runs no other run started. */
  readonly startedByNone: SQL
}

/** The runs whose failure text the list shows as it is stored. */
const asStoredCondition = (
  { names, since, startedByNone }: RunsShownAsStored,
  columns: SearchedColumns
): SQL =>
  (since === undefined
    ? undefined
    : and(
        inArray(columns.automationName, [...names]),
        gte(columns.createdAt, since),
        startedByNone ? columns.startedByNone : undefined
      )) ?? sql`1 = 0`

/** The condition `term` puts on the runs list; none for an absent term. */
export const runSearchConditions = (
  term: string | undefined,
  search: RunErrorSearch | undefined,
  columns: SearchedColumns
): ReadonlyArray<SQL> => {
  if (term === undefined || term === '') return []
  if (search === undefined) return searchAnyColumn(term, columns.automationName, columns.error)
  const inError = containsInsensitive(columns.error, term)
  const asStored = asStoredCondition(search.asStored, columns)
  const match =
    search.kind === 'judge'
      ? and(inError, not(asStored))
      : or(
          containsInsensitive(columns.automationName, term),
          and(inError, or(asStored, inArray(columns.id, [...search.shown])))
        )
  return match === undefined ? [] : [match]
}
