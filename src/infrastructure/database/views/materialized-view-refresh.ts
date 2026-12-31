/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Data, Effect } from 'effect'
import { driverErrorCodeOf } from '@/domain/errors/driver-failure'
import {
  REFRESH_TIMEOUT_MINUTES,
  refreshTimeoutSentence,
  type MaterializedViewDeclaration,
} from '@/domain/models/app/tables/views/refresh-service'
import type { PgDb } from '@/infrastructure/database/drizzle/db'

/** A recompute PostgreSQL refused; the view keeps the rows it held. */
export class MaterializedViewRefreshError extends Data.TaggedError('MaterializedViewRefreshError')<{
  readonly viewId: string
  readonly cause: unknown
}> {}

/**
 * Recompute one materialized view, in a transaction of its own whose
 * statements stop after {@link REFRESH_TIMEOUT_MINUTES} minutes (a migration,
 * which recreates the view, keeps none). `REFRESH MATERIALIZED VIEW` is one
 * statement: when it fails or runs out of time (a concurrent refresh whose new
 * rows give two rows one key), PostgreSQL keeps the rows the view held, and
 * readers keep reading them. `CONCURRENTLY` needs the unique index the
 * migration creates on `refresh.key`; the view id is bound as an identifier.
 */
export const refreshMaterializedView = (
  client: PgDb,
  view: Pick<MaterializedViewDeclaration, 'viewId' | 'concurrently'>
): Effect.Effect<void, MaterializedViewRefreshError> =>
  Effect.tryPromise({
    try: () =>
      client.transaction(async (tx) => {
        // sql-literal: number -- a module constant, the minutes a recompute may run
        await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${REFRESH_TIMEOUT_MINUTES}min'`))
        await tx.execute(
          sql`REFRESH MATERIALIZED VIEW ${view.concurrently ? sql.raw('CONCURRENTLY ') : sql.raw('')}${sql.identifier(view.viewId)}`
        )
      }),
    catch: (cause) => new MaterializedViewRefreshError({ viewId: view.viewId, cause }),
  }).pipe(Effect.asVoid, Effect.withSpan('database.refresh-materialized-view'))

/**
 * What an operator reads of a refused recompute: the timeout's sentence when
 * the statement timeout stopped it, the database's own words otherwise.
 */
export const describeRefreshFailure = (error: MaterializedViewRefreshError): string =>
  refreshTimeoutSentence(error.viewId, driverErrorCodeOf(error.cause)) ??
  `The materialized view "${error.viewId}" could not be refreshed and keeps its previous rows: ${error.cause instanceof Error ? error.cause.message : String(error.cause)}`
