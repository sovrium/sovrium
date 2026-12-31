/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { relativeDateClockAt } from '@/domain/models/app/pages/components/relative-date-filter'
import { viewFiltersForReader } from '@/domain/models/app/tables/views/view-read-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/table-repository'
import type { Table } from '@/domain/models/app/tables'

/**
 * The `filters` of a count, rollup or lookup field as of this read: each
 * relative date (`$today`, `$now-1h`) read against the server's clock, through
 * the one resolution a view's filters take, and a value that claims to be one
 * and is not matching no related record. A day token on a moment field of the
 * RELATED table (`relatedTable`, required so a door cannot forget it, as the
 * app's `tables` a looked-up moment is found through) is the instant its day begins in the instance zone, and a condition on its
 * many-to-many field reads the links as stored. The read view computes the
 * same filter against the database's clock; the request-time narrowing that
 * recounts and re-reads for one reader goes through here, so both agree.
 */
export const relationalFilterAsOfRead = (
  filters: unknown,
  relatedTable: Pick<Table, 'name' | 'fields'>,
  tables: readonly Table[] | undefined
): Effect.Effect<QueryFilterNode, never, never> =>
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const clock = relativeDateClockAt(serverNow(env), instanceZoneId(env))
    return viewFiltersForReader(filters, undefined, clock, relatedTable, tables) as QueryFilterNode
  }).pipe(Effect.withSpan('tables.relational-filter-as-of-read'))

/** {@link relationalFilterAsOfRead} for a link that may declare no `filters`: none then. */
export const linkFiltersAsOfRead = (
  link: {
    readonly filters?: unknown
    readonly relatedTable: Pick<Table, 'name' | 'fields'>
  },
  tables: readonly Table[] | undefined
): Effect.Effect<QueryFilterNode | undefined, never, never> =>
  Effect.gen(function* () {
    return link.filters === undefined
      ? undefined
      : yield* relationalFilterAsOfRead(link.filters, link.relatedTable, tables)
  }).pipe(Effect.withSpan('tables.link-filters-as-of-read'))
