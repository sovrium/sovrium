/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Option } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { SharedRowCounts } from '@/application/ports/services/shared-row-counts'
import {
  reachKeyOf,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { QueryFilter } from '@/application/ports/repositories/tables/query-filter'
import type {
  AggregateQuery,
  AggregationResult,
  LookupReadMask,
  TableReadError,
} from '@/application/ports/repositories/tables/table-repository'

/** What one count of rows asks: the rows of a table, under a filter, for a reader. */
export interface CountedRows {
  readonly session: Readonly<UserSession>
  readonly tableName: string
  readonly filter?: QueryFilter
  readonly includeDeleted?: boolean
  readonly lookupMasks?: readonly LookupReadMask[]
  readonly aggregate: AggregateQuery
}

/** Whether an aggregate asks the plain count of rows and nothing else. */
const isPlainCount = (aggregate: Readonly<AggregateQuery>): boolean =>
  Object.entries(aggregate).every(([name, value]) =>
    name === 'count' ? value === true : name === 'shortcut' || value === undefined
  ) && aggregate.count === true

/**
 * The key of a plain count: the same table, filter (the reader's row rule
 * folded in), deleted rows alike, the same masks, the same reader, within the
 * same organisation. `undefined`
 * when the question cannot be written as a key: it is then not shared.
 */
const keyOf = (rows: CountedRows, reach: OrganizationReach): string | undefined => {
  const parts = [
    rows.tableName,
    rows.filter ?? null,
    rows.includeDeleted === true,
    rows.lookupMasks ?? [],
    rows.session.userId,
    reachKeyOf(reach),
  ]
  return Option.getOrUndefined(Option.liftThrowable(() => JSON.stringify(parts))())
}

/**
 * `read`, the count of `rows`, asked once per page request when it is a plain
 * count of rows and the request shares its counts ({@link SharedRowCounts}):
 * a grid's total and a figure counting the same rows are then one statement.
 * Any other aggregate, or a request that shares nothing, runs `read` as it is.
 */
export const countRowsOnce = (
  rows: CountedRows,
  read: Effect.Effect<AggregationResult, TableReadError, OrganizationBoundary>
): Effect.Effect<AggregationResult, TableReadError, OrganizationBoundary> => {
  if (!isPlainCount(rows.aggregate)) return read.pipe(Effect.withSpan('tables.count-rows-once'))
  return Effect.gen(function* () {
    const reach = yield* OrganizationBoundary
    const key = keyOf(rows, reach)
    const counted = read.pipe(withinReach(reach))
    const shared = yield* Effect.serviceOption(SharedRowCounts)
    return yield* key !== undefined && Option.isSome(shared)
      ? shared.value.count(key, counted)
      : counted
  }).pipe(Effect.withSpan('tables.count-rows-once'))
}
