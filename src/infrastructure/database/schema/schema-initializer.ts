/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Data, type Config } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { AuthConfigRequiredForUserFields } from '@/domain/errors/auth-config-required-error'
import { ConfigRejectedError } from '@/domain/errors/config-rejected'
import { SchemaInitializationError } from '@/domain/errors/schema-initialization-error'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { configSqlRefusal } from '@/domain/models/app/config-sql-validation'
import { postgresBlockEngineRefusal } from '@/domain/models/app/postgres/postgres-validation'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { logDebug } from '@/infrastructure/logging/logger'
import { declaresAiFields, sweepOrphanAiStatuses } from '../ai-status-orphans'
import { withFreshTableColumns } from '../sql/dialect-introspection'
import { tablesWithRecordLanguages } from '../sql/sql-translatable-columns'
import { withScopeTableKeys } from './apply-schema-defaults'
import { reconcileApprovalLocksAtBoot } from './approval-locks-step'
import { reconcileCommandSearchIndexes } from './command-search-fts'
import { commandSearchTablesOf } from './command-search-fts-concurrent'
import { releaseTableNamesHeldByIndexes } from './derived-index-name-release'
import { derivedIndexesAfterListen, reconcileDerivedIndexes } from './derived-indexes-step'
import { generateSchemaChecksum } from './migration-audit-trail'
import { functionsCurrent } from './postgres-functions-fence'
import { postgresBlockCurrent } from './postgres-objects-step'
import { triggersCurrent } from './postgres-triggers-step'
import { executeSchemaInit, checkShouldSkipMigration } from './schema-initializer-execute'
import { executeMigrationSteps, type SchemaInitOptions } from './schema-migration-steps'
import { cleanupObsoleteViews } from './schema-view-steps'
import type { BetterAuthUsersTableRequired } from '../auth/auth-validation'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

export type { SchemaInitOptions } from './schema-migration-steps'

/** The migration's consents, and who builds the derived indexes. */
export interface SchemaInitializerOptions extends SchemaInitOptions {
  /**
   * Set by a server's boot: on PostgreSQL the derived indexes are left to the
   * server, which reconciles them once it listens (`derived-indexes-step.ts`).
   * Omitted (every command that never serves), they are reconciled inline.
   */
  readonly derivedIndexesAfterListen?: boolean
}

// Re-export error types for convenience
export { AuthConfigRequiredForUserFields } from '@/domain/errors/auth-config-required-error'
export { SchemaInitializationError } from '@/domain/errors/schema-initialization-error'
export { BetterAuthUsersTableRequired } from '../auth/auth-validation'

export class NoDatabaseUrlError extends Data.TaggedError('NoDatabaseUrlError')<{
  readonly message: string
}> {}

/**
 * Error type union for schema initialization
 */
export type SchemaError =
  | SchemaInitializationError
  | NoDatabaseUrlError
  | BetterAuthUsersTableRequired
  | AuthConfigRequiredForUserFields

const toInitError = (error: { readonly message: string; readonly cause?: unknown }) =>
  new SchemaInitializationError({ message: error.message, cause: error.cause })

/**
 * Whether the `postgres` block, the database functions and the declared
 * triggers are as the last migration left them. The functions are checked on the path that migrates
 * nothing too: a context changed by hand, or a role's reach changed, migrates;
 * a function role that can read more than its fence allows refuses the start.
 */
const postgresObjectsCurrent = (
  dialectConfig: ReturnType<typeof parseDatabaseDialectConfig>,
  app: App
): Effect.Effect<boolean, SchemaInitializationError> =>
  Effect.gen(function* () {
    if (!(yield* postgresBlockCurrent(dialectConfig, app))) return false
    if (!(yield* functionsCurrent(dialectConfig, app).pipe(Effect.mapError(toInitError)))) {
      return false
    }
    return yield* triggersCurrent(dialectConfig, app).pipe(Effect.mapError(toInitError))
  })

/**
 * The derived indexes: inline on SQLite and for a command that never serves;
 * on PostgreSQL a server builds them after it starts answering
 * (`derived-indexes-step.ts`), so the start leaves them.
 */
const derivedIndexesStep = (
  dialectConfig: ReturnType<typeof parseDatabaseDialectConfig>,
  app: App,
  options: SchemaInitializerOptions
): Effect.Effect<void> =>
  derivedIndexesAfterListen(dialectConfig.dialect, options.derivedIndexesAfterListen)
    ? Effect.void
    : reconcileDerivedIndexes(dialectConfig, app)

/**
 * The palette's search indexes: inline on SQLite and for a command that never
 * serves; on PostgreSQL a server builds them once it answers, with the derived
 * indexes (`command-search-fts-concurrent.ts`).
 */
const commandSearchIndexesStep = (
  dialectConfig: ReturnType<typeof parseDatabaseDialectConfig>,
  searchTables: readonly Table[],
  options: SchemaInitializerOptions
): Effect.Effect<void> =>
  derivedIndexesAfterListen(dialectConfig.dialect, options.derivedIndexesAfterListen)
    ? Effect.void
    : reconcileCommandSearchIndexes(dialectConfig, searchTables)

/**
 * Initialize database schema from app configuration (internal with error handling)
 *
 * Uses Bun's native SQL driver (bun:sql) for:
 * - Zero-dependency PostgreSQL access
 * - Optimal performance on Bun runtime
 * - Built-in connection pooling
 * - Transaction support with automatic rollback
 *
 * Errors are logged and handled internally - returns Effect<void, never>
 * for simpler composition in application layer.
 *
 * @see [internal ref] — the decision.
 */
const initializeSchemaInternal = (
  app: App,
  options: SchemaInitializerOptions
): Effect.Effect<void, SchemaError | Config.ConfigError> =>
  Effect.gen(function* () {
    // Normalize tables to empty array if undefined
    const tables = app.tables ?? []

    // Authorship fields (created-by, updated-by, deleted-by) are allowed without
    // auth config — when auth is not configured, these fields will be NULL.
    //
    // Resolve the active database dialect (single source of truth). PostgreSQL
    // when DATABASE_URL is set; SQLite (zero-config, frugal-by-default) otherwise.
    // Schema initialization always runs — SQLite is a real database, not a
    // "skip the database" mode.
    const dialectConfig = parseDatabaseDialectConfig(yield* ProcessEnv)
    // A `postgres` block needs PostgreSQL, and each piece of configuration SQL
    // reads as one statement on this engine: whichever command migrates, and on
    // EVERY boot, the one the fast path below would take included.
    const refusal =
      postgresBlockEngineRefusal(app, dialectConfig.dialect) ??
      configSqlRefusal(app, dialectConfig.dialect)
    if (refusal !== undefined) {
      return yield* new SchemaInitializationError({
        message: refusal,
        cause: new ConfigRejectedError(refusal),
      })
    }

    // The tables the search indexes read: a column a `postgres.columns` entry types is cast to text.
    const searchTables = commandSearchTablesOf(app)

    // Fast path: Check if schema checksum matches (before opening transaction)
    const currentChecksum = generateSchemaChecksum(app)
    const shouldSkipMigration = yield* checkShouldSkipMigration(
      dialectConfig,
      currentChecksum,
      // Stamped with the app's languages, as the migration reads them: a
      // translatable unique field's per-language indexes are named by language.
      tablesWithRecordLanguages({
        tables: withScopeTableKeys(tables, app),
        languages: app.languages,
        auth: app.auth,
      }),
      sanitizeTableName
    )

    // Even if migration is skipped, obsolete views still need cleanup —
    // they may have been created manually via SQL. The checksum hashes the
    // tables alone: a `postgres` block edited on unchanged tables migrates.
    if (shouldSkipMigration && (yield* postgresObjectsCurrent(dialectConfig, app))) {
      yield* cleanupObsoleteViews(dialectConfig, tables)
      // Deliberately reconciled on the SKIP path too. The command-palette
      // search indexes are introduced by a BINARY upgrade rather than by a
      // config edit, and the checksum only hashes `app.tables` — so a
      // deployment whose config never changes would take this fast path
      // forever and never acquire them. Idempotent, and silent when the
      // indexes are already in place.
      yield* commandSearchIndexesStep(dialectConfig, searchTables, options)
      // The derived indexes follow every read of the app, a page's data source
      // included, which the checksum does not hash: reconciled on this path too,
      // or left to the server once it listens.
      yield* derivedIndexesStep(dialectConfig, app, options)
      // The approval locks follow the automations, which the checksum does not
      // hash: a locking request added to unchanged tables lands here. Nothing
      // is written when the installed locks already are the wanted ones.
      yield* reconcileApprovalLocksAtBoot(dialectConfig, app)
      // The statuses of records removed outside the engine go at every start,
      // as the migration's own step would: an unchanged config migrates nothing.
      if (declaresAiFields(app)) {
        yield* executeSchemaInit(dialectConfig, tables, app, (tx, stepTables, stepApp) =>
          sweepOrphanAiStatuses(tx, stepApp.name, stepTables)
        )
      }
      return
    }

    // Execute schema initialization (even if tables is empty - to drop obsolete tables).
    // `executeMigrationSteps` is passed as the per-transaction work callback —
    // the dialect-aware transaction plumbing lives in schema-initializer-execute.ts.
    // First in the transaction, a derived index under a name a declared table now
    // takes is released (`derived-index-name-release.ts`): no table DDL runs before.
    yield* executeSchemaInit(dialectConfig, tables, app, (tx, stepTables, stepApp) =>
      releaseTableNamesHeldByIndexes(tx, stepApp).pipe(
        Effect.andThen(executeMigrationSteps(tx, stepTables, stepApp, options))
      )
    )

    // AFTER the migration transaction, not inside it: the indexes are built
    // over columns the migration may have just created, and a failure here
    // must not roll back real table DDL — the palette degrades to an
    // unindexed scan, which is exactly the pre-hardening behaviour.
    yield* commandSearchIndexesStep(dialectConfig, searchTables, options)
    // Outside the migration transaction too: PostgreSQL builds them concurrently.
    yield* derivedIndexesStep(dialectConfig, app, options)

    logDebug('[schema] database schema initialized')
  })

/**
 * Initialize database schema from app configuration
 *
 * Configuration errors propagate, others are wrapped; cached column lists are reset around it.
 *
 * Propagated errors:
 * - AuthConfigRequiredForUserFields: auth not configured but user fields used
 * - SchemaInitializationError: schema creation failed (database likely required)
 *
 * @param app - Application configuration with tables
 * @param options - consents for this run, none at boot, and who builds the derived indexes
 * @returns Effect that propagates configuration errors but logs optional failures
 */
export const initializeSchema = (
  app: App,
  options: SchemaInitializerOptions = {}
): Effect.Effect<void, AuthConfigRequiredForUserFields | SchemaInitializationError> =>
  withFreshTableColumns(initializeSchemaInternal(app, options)).pipe(
    Effect.catch(
      (error): Effect.Effect<void, AuthConfigRequiredForUserFields | SchemaInitializationError> => {
        // Re-throw auth config errors - these are fatal configuration issues
        if (error instanceof AuthConfigRequiredForUserFields) {
          return Effect.fail(error)
        }
        // Re-throw schema initialization errors - database is required when tables are defined
        if (error instanceof SchemaInitializationError) {
          return Effect.fail(error)
        }
        // Wrap any other error (most commonly `SQLExecutionError` from a bad
        // CREATE TABLE / CREATE VIEW DDL) as `SchemaInitializationError` so
        // boot fails fast with a stack trace instead of silently swallowing the
        // failure. Postgres rejects bad DDL at parse time so it always
        // surfaces; SQLite tolerates broken view bodies until they're queried
        // (manifesting as runtime 500s on every record-list request) — losing
        // the boot-time signal made the partner-app `reciprocalField` rollup
        // bug invisible for hours of debugging. See the regression in
        // `schema-initializer.sqlite.smoke.test.ts`.
        const errorMessage =
          error instanceof Error
            ? error.message
            : ((error as { _tag?: string })._tag ?? String(error))
        return Effect.fail(
          new SchemaInitializationError({
            message: `Schema initialization failed: ${errorMessage}`,
            cause: error,
          })
        )
      }
    )
  )
