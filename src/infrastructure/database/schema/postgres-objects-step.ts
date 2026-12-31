/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two migration steps of an app's `postgres` block, inside the boot's one
 * transaction so a refusal or a failure rolls everything back together:
 *
 *  1. BEFORE any table is touched: every check that needs the server (an
 *     extension it provides, at a version it offers or can reach), then the
 *     extensions and the declared types, then the column types against the
 *     database's own catalogue.
 *  2. AFTER the tables, BEFORE the views: each typed column converted (or
 *     converted back), then the types and the extensions the engine created
 *     and the config no longer declares dropped, with `RESTRICT`.
 *
 * Every statement runs inside the transaction. PostgreSQL accepts each of
 * them there: `CREATE`/`ALTER`/`DROP EXTENSION`, `CREATE TYPE`, `ALTER TYPE …
 * ADD VALUE` (since PostgreSQL 12; the value cannot be USED before the commit,
 * which is why a column in a declared enum carries no CHECK of its options),
 * and `CREATE DOMAIN`.
 *
 * The block no longer places tables in an access method: a table an earlier
 * release moved stays in the method it has, and the rows that release recorded
 * for it are forgotten in step 2.
 */

import { SQL } from 'bun'
import { Effect } from 'effect'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import {
  CREATE_NOTIFICATION_KEY_TABLE,
  freshNotificationKey,
  INSERT_NOTIFICATION_KEY,
} from '../notification-signature'
import { postgresClientOptions } from '../sql/postgres-client-options'
import {
  executeSQL,
  postgresTransactionLike,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { refuseSeveralStatements } from './config-sql-statements'
import { preflightOperatorAccessMethod, reconcileColumnTypes } from './postgres-columns-step'
import {
  applyExtensions,
  dropUndeclaredExtensions,
  preflightExtensions,
  refuseExtensionsStillUsed,
} from './postgres-extensions-step'
import { clearFunctionContexts } from './postgres-functions-clear'
import { buildFunctionContexts } from './postgres-functions-step'
import {
  ensurePostgresObjectsRecord,
  forgetPostgresObject,
  forgetRetiredRecordRows,
  postgresBlockHash,
  postgresObjectsRecordExists,
  readPostgresObjects,
  readRecordedBlockHash,
  recordPostgresObject,
} from './postgres-objects-record'
import { buildDatabaseTriggers, clearDatabaseTriggers } from './postgres-triggers-step'
import {
  applyDeclaredTypes,
  dropUndeclaredTypes,
  preflightColumnTypes,
  preflightDomainBases,
} from './postgres-types-step'
import { createRefreshKeys, refuseRemovedViewColumns } from './query-view-dependencies'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/** Whether this migration has a block to apply, or one applied before to take back. */
const hasPostgresWork = (
  tx: TransactionLike,
  app: App
): Effect.Effect<boolean, SQLExecutionError> =>
  tx.dialect !== 'postgres'
    ? Effect.succeed(false)
    : app.postgres !== undefined
      ? Effect.succeed(true)
      : postgresObjectsRecordExists(tx)

/** The block's three parts, each empty when absent. */
const partsOf = (app: App) => ({
  extensions: app.postgres?.extensions ?? [],
  types: app.postgres?.types ?? [],
  columns: app.postgres?.columns ?? {},
})

/** Step 1: the server checks, then the extensions and the declared types. */
const applyPostgresObjectsBeforeTables = (
  tx: TransactionLike,
  app: App,
  tables: readonly Table[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (!(yield* hasPostgresWork(tx, app))) return
    const { extensions, types, columns } = partsOf(app)
    yield* preflightExtensions(tx, extensions)
    if (app.postgres !== undefined) yield* ensurePostgresObjectsRecord(tx)
    const recorded = yield* readPostgresObjects(tx)
    const appRelations = new Set(tables.map(getPhysicalTableName))
    yield* refuseExtensionsStillUsed(tx, extensions, recorded, appRelations)
    yield* applyExtensions(tx, extensions)
    yield* preflightDomainBases(tx, types)
    yield* applyDeclaredTypes(tx, types, recorded)
    yield* preflightColumnTypes(tx, columns)
  }).pipe(Effect.withSpan('schema.postgres-objects-before-tables'))

/** Step 2: the columns, then what the config no longer declares. */
const runBeforeViews = (
  tx: TransactionLike,
  app: App,
  tables: readonly Table[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (!(yield* hasPostgresWork(tx, app))) return
    const { extensions, types } = partsOf(app)
    const recorded = yield* readPostgresObjects(tx)
    yield* reconcileColumnTypes(tx, tables, recorded)
    // Rows an earlier release wrote for a table it placed: the table stays put.
    if (recorded.length > 0) yield* forgetRetiredRecordRows(tx)
    yield* dropUndeclaredTypes(tx, types, recorded)
    yield* dropUndeclaredExtensions(tx, extensions, recorded)
    const hash = postgresBlockHash(app)
    yield* hash === undefined
      ? forgetPostgresObject(tx, 'block', 'checksum')
      : recordPostgresObject(tx, { kind: 'block', name: 'checksum', detail: hash })
  }).pipe(Effect.withSpan('schema.postgres-objects-after-tables'))

/** The notification signing key, stored when none is; PostgreSQL only (`notification-signature.ts`). */
const ensureNotificationKey = (tx: TransactionLike): Effect.Effect<void, SQLExecutionError> =>
  tx.dialect !== 'postgres'
    ? Effect.void
    : Effect.gen(function* () {
        const fresh = freshNotificationKey()
        yield* executeSQL(tx, CREATE_NOTIFICATION_KEY_TABLE)
        yield* executeSQL(tx, INSERT_NOTIFICATION_KEY, [fresh.inner, fresh.outer])
      })

/**
 * Whether the block this boot declares is the one the last migration applied.
 * The schema checksum hashes the tables alone, so a block edited (or removed)
 * on unchanged tables would otherwise take the fast path and never apply.
 * Always current on SQLite, which holds no block.
 */
export const postgresBlockCurrent = (
  config: DatabaseDialectConfig,
  app: App
): Effect.Effect<boolean> =>
  config.dialect !== 'postgres'
    ? Effect.succeed(true)
    : Effect.acquireUseRelease(
        Effect.sync(() => new SQL(postgresClientOptions(config.databaseUrl, { max: 1 }))),
        (db) =>
          readRecordedBlockHash(postgresTransactionLike(db)).pipe(
            Effect.map((recorded) => recorded === postgresBlockHash(app))
          ),
        // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path.
        (db) => Effect.promise(() => db.close())
      ).pipe(
        // effect-swallow: an unreadable record cannot prove the block unchanged, so the full migration runs, which is the safe direction.
        Effect.orElseSucceed(() => false)
      )

/**
 * The PostgreSQL steps before any table is created or altered: the block's
 * server checks, extensions and types, then the refusal of a column removed
 * or renamed under a view whose query still reads it.
 */
export const runBeforeTables = (
  tx: TransactionLike,
  tables: readonly Table[],
  app: App,
  previousSchema: { readonly tables: readonly object[] } | undefined
): Effect.Effect<void, SQLExecutionError> =>
  refuseSeveralStatements(tx, tables, app).pipe(
    // The key the engine's triggers sign their notifications with, before any of them is written.
    Effect.andThen(ensureNotificationKey(tx)),
    // The operator's table access method, which every table this migration creates is placed in.
    Effect.andThen(tx.dialect === 'postgres' ? preflightOperatorAccessMethod(tx) : Effect.void),
    Effect.andThen(applyPostgresObjectsBeforeTables(tx, app, tables)),
    // The database functions' context views read the tables: dropped before any table changes.
    Effect.andThen(clearFunctionContexts(tx)),
    // The declared triggers: dropped before any table changes, so no table
    // change and no data a migration rewrites meets them; rebuilt after.
    Effect.andThen(clearDatabaseTriggers(tx, app)),
    Effect.andThen(refuseRemovedViewColumns(tx, tables, previousSchema))
  )

/**
 * The views' step wrapped in the PostgreSQL steps around it: the block's
 * columns before (step 2), then the unique index of each
 * materialized view that names its key, then the database functions.
 */
export const aroundViews = <E>(
  input: { readonly tx: TransactionLike; readonly app: App; readonly tables: readonly Table[] },
  createViews: Effect.Effect<void, E>
): Effect.Effect<void, E | SQLExecutionError> =>
  runBeforeViews(input.tx, input.app, input.tables).pipe(
    Effect.andThen(createViews),
    Effect.andThen(createRefreshKeys(input.tx, input.tables)),
    // The database functions, whose context views read every table and view.
    Effect.andThen(buildFunctionContexts(input.tx, input.app)),
    // The declared triggers, whose functions follow the database functions' fence.
    Effect.andThen(buildDatabaseTriggers(input.tx, input.app))
  )
