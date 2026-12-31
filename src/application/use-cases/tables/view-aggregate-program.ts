/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The aggregate read of one VIEW — `GET /api/tables/:table/aggregate?view=<id>`.
 *
 * The figures a KPI bound to a view shows, computed by the database over every
 * record the view returns its reader: the view's `filters` first (a condition
 * naming the reader read as hers, exactly as the view's records route reads
 * it), then the caller's own filter, search and row rule, which the route
 * hands in already folded together. The computation itself is the table's
 * aggregate read, so a figure over a view and a figure over its table are one
 * implementation, with the same reader rows and related-text rules.
 *
 * The view's grant is asked again here, though the route has already answered
 * a caller it does not admit: a view she may not read is answered as one that
 * does not exist, never computed.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { NotFoundError } from '@/domain/errors'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { relativeDateClockAt } from '@/domain/models/app/pages/components/relative-date-filter'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import {
  findViewByKey,
  mergeViewFilter,
  viewFiltersForReader,
} from '@/domain/models/app/tables/views/view-read-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import {
  createAggregateRecordsProgram,
  type AggregateRecordsAnswer,
  type AggregateRecordsConfig,
} from './aggregate-records-program'
import { viewReadAdmits } from './table-operations'
import { readerWithAttributes } from './view-records-program'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilter,
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { ValidationError } from '@/domain/errors'

export interface ViewAggregateConfig extends Omit<
  AggregateRecordsConfig,
  'readerRows' | 'includeDeleted'
> {
  readonly viewId: string
  /** The `user_access` roles the caller holds, which a view inheriting its table's read counts. */
  readonly accessRoles: readonly string[]
  /** The table passwords a visitor unlocked on a page, which the table's read verdict counts. */
  readonly unlockedReadPasswords?: ReadonlySet<string>
}

/** The view's filters, as this reader reads them, ahead of `filter`. */
const behindView = (
  viewFilters: unknown,
  filter: QueryFilter | undefined
): QueryFilter | undefined => mergeViewFilter(viewFilters, filter) as QueryFilter | undefined

export function createViewAggregateProgram(
  config: ViewAggregateConfig
): Effect.Effect<
  AggregateRecordsAnswer,
  TableReadError | ValidationError | NotFoundError,
  TableRepository | AuthRepository | DataSourceRepository | OrganizationBoundary
> {
  return Effect.gen(function* () {
    const { app, session, userRole } = config
    const table = findTableByIdOrName(app.tables, config.tableName)
    const view = findViewByKey(table?.views, config.viewId)
    const caller = {
      role: userRole,
      groups: config.userGroups ?? [],
      accessRoles: config.accessRoles,
      anonymous: isGuestSession(session.userId),
      unlockedReadPasswords: config.unlockedReadPasswords,
    }
    if (table === undefined || view === undefined || !viewReadAdmits(app, table, view, caller)) {
      return yield* Effect.fail(new NotFoundError('View not found'))
    }
    // A condition naming the reader (`owner equals $currentUser.id`) reads as hers.
    const reader = yield* readerWithAttributes(config)
    // A relative date (`$today`, `$now-1h`) reads as of this request.
    const env = yield* ProcessEnv
    const clock = relativeDateClockAt(serverNow(env), instanceZoneId(env))
    const viewFilters = viewFiltersForReader(view.filters, reader, clock, table, app.tables)
    const { ratio } = config
    return yield* createAggregateRecordsProgram({
      ...config,
      tableName: table.name,
      filter: behindView(viewFilters, config.filter),
      // The trash is a privilege of the records route, never of a view.
      includeDeleted: false,
      ...(ratio === undefined
        ? {}
        : {
            ratio: {
              numerator: behindView(viewFilters, ratio.numerator),
              denominator: behindView(viewFilters, ratio.denominator),
            },
          }),
    })
  }).pipe(Effect.withSpan('tables.create-view-aggregate-program'))
}
