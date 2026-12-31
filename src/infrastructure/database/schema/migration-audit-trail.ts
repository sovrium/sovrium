/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Migration Audit Trail
 *
 * Provides functions to track schema migrations, record checksums, and log rollback operations.
 *
 * ## Why Raw SQL Instead of Drizzle Query Builder?
 *
 * These functions use raw SQL via `executeSQL()` instead of Drizzle's query builder because:
 *
 * 1. **Transaction Type Incompatibility**: The schema-initializer uses `SQL.begin()` from bun:sql,
 *    which provides a transaction object with only an `unsafe()` method for raw SQL execution.
 *
 * 2. **Drizzle Requirement**: Drizzle's query builder (`insert()`, `select()`, `where()`) requires
 *    a full `drizzle()` database instance wrapping an `SQL` client, not the raw transaction object.
 *
 * 3. **Architectural Constraint**: Refactoring to use `db.transaction()` instead of `SQL.begin()`
 *    would require significant changes to schema-initializer.ts and related files.
 *
 * The Drizzle schema definitions in `../drizzle/schema/migration-audit.ts` are used for:
 * - Drizzle migrations (creating the tables)
 * - Type exports for consumers
 * - Table name constants (below)
 *
 * @see src/infrastructure/database/drizzle/schema/migration-audit.ts - Drizzle schema definitions
 * @see src/infrastructure/database/schema/schema-initializer.ts - Uses SQL.begin() transactions
 */

import { createHash } from 'node:crypto'
import { getTableName } from 'drizzle-orm'
import { Effect } from 'effect'
import { logDebug } from '@/infrastructure/logging/logger'
import {
  sovriumMigrationHistory,
  sovriumMigrationLog,
  sovriumSchemaChecksum,
} from '../drizzle/schema'
import { FORMULA_ENGINE_VERSION } from '../formula/formula-engine-version'
import { qualifiedSystemTable, systemObjectExistsSql, nowSqlLiteral } from '../sql/dialect-ddl'
import { executeSQL, SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { withOrganizationSnapshot } from '../sql/sql-organization-column'
import { upgradeFormReferencedAttachments } from './apply-schema-defaults'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * A system table's name derived from the Drizzle schema, on the statement's engine.
 *
 * `getTableName()` returns the bare table name (`schema_checksum`); the
 * dialect-aware `qualifiedSystemTable()` then prepends `system.` on PostgreSQL
 * (a real schema) or `system_` on SQLite (a flat-prefix table — SQLite has no
 * schemas). This keeps every raw SQL string below dialect-agnostic.
 */
const systemTable = (tx: TransactionLike, table: Parameters<typeof getTableName>[0]): string =>
  qualifiedSystemTable(tx.dialect, getTableName(table))

/** Whether the checksum table exists, as a catalogue query on the statement's engine. */
const checksumExistsSql = (tx: TransactionLike) =>
  systemObjectExistsSql(tx.dialect, 'schema_checksum')

/**
 * Create schema snapshot object from app configuration
 * Extracts tables array (including views) for consistent serialization
 *
 * IMPORTANT: Views are part of table definitions (table.views property).
 * Including tables in the snapshot automatically includes views, since views
 * are nested within table objects. This ensures that view changes trigger
 * schema migrations correctly. Form-referenced attachment columns are resolved in.
 */
const createSchemaSnapshot = (app: App): { readonly tables: readonly object[] } => ({
  tables: withOrganizationSnapshot(upgradeFormReferencedAttachments(app.tables ?? [], app), app),
})

/**
 * Normalize the `schema` column value read back from `system.schema_checksum`
 * into a parsed `{ tables }` object, regardless of dialect.
 *
 * Why this is needed
 * ------------------
 * `storeSchemaChecksum` writes the schema as a JSON **string**. How that value
 * comes back out of a raw `SELECT` depends on the dialect:
 *
 *   - **PostgreSQL** — the column is `jsonb`. The `bun-sql` driver parses a
 *     `jsonb` value to a JavaScript object automatically, so `row.schema` is
 *     already `{ tables: [...] }`.
 *   - **SQLite** — the column is `TEXT` (SQLite has no `jsonb`). A raw
 *     `executeSQL` `SELECT` returns the column verbatim as a JSON **string** —
 *     the Drizzle `mode: 'json'` auto-parse only applies to the query-builder
 *     API, not to the hand-written raw SQL the schema-checksum path uses.
 *
 * Without this normalization, `row.schema.tables` is `undefined` on SQLite and
 * the downstream `calculateChecksum` crashes on `JSON.stringify(undefined)`.
 * The helper is a no-op when the value is already an object (PostgreSQL).
 */
const normalizeStoredSchema = (
  value: unknown
): { readonly tables: readonly object[] } | undefined => {
  if (value === null || value === undefined) return undefined
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return parsed as { readonly tables: readonly object[] }
}

/**
 * Recursively sort object keys to ensure consistent serialization
 * PostgreSQL JSONB reorders object properties, so we must normalize before hashing
 */
const sortObjectKeys = (obj: unknown): unknown => {
  if (obj === null || obj === undefined) return obj
  if (typeof obj !== 'object') return obj
  if (Array.isArray(obj)) return obj.map(sortObjectKeys)

  // Sort object keys alphabetically and recursively sort nested objects
  const objRecord = obj as Record<string, unknown>
  const keys = Object.keys(objRecord).toSorted()

  return keys.reduce(
    (sorted, key) => ({
      ...sorted,
      [key]: sortObjectKeys(objRecord[key]),
    }),
    {} as Record<string, unknown>
  )
}

/**
 * Calculate SHA-256 checksum from schema tables
 * Used by both generation and validation
 *
 * CRITICAL: Properties are sorted before hashing to ensure consistent checksums
 * regardless of property insertion order (JavaScript objects) or JSONB normalization.
 */
const calculateChecksum = (tables: readonly object[]): string => {
  // Sort object keys recursively to normalize property order
  const normalizedTables = sortObjectKeys(tables)
  const schemaJson = JSON.stringify(normalizedTables, undefined, 2)

  return createHash('sha256').update(schemaJson).digest('hex')
}

/**
 * The placeholder for bound JSON text going into a `schema` column.
 *
 * On PostgreSQL the column is `jsonb`, and `bun:sql` encodes a bound JS string
 * for a `jsonb` slot as a JSON STRING scalar — even under `$n::jsonb` — so the
 * snapshot would be stored as one quoted string rather than an object. Casting
 * through `text` first makes PostgreSQL parse it, exactly as it parsed the
 * quoted literal this replaced. On SQLite the column holds text, and the bound
 * string is stored as-is.
 */
const jsonTextParam = (dialect: DatabaseDialect, position: number): string =>
  dialect === 'sqlite' ? `$${position}` : `CAST(CAST($${position} AS text) AS jsonb)`

/** The placeholder for epoch milliseconds into `applied_at`: UTC `timestamp` (PostgreSQL), as-is (SQLite). */
const appliedAtParam = (dialect: DatabaseDialect, position: number): string =>
  dialect === 'sqlite'
    ? `$${position}`
    : `(to_timestamp(CAST($${position} AS double precision) / 1000) AT TIME ZONE 'UTC')`

/** The checksum of the current schema state: SHA-256 of the JSON-serialized schema. */
export const generateSchemaChecksum = (app: App): string => {
  const schemaSnapshot = createSchemaSnapshot(app)
  return calculateChecksum(schemaSnapshot.tables)
}

/** Record a migration: its checksum, its snapshot with the ids the author wrote, its time. */
export const recordMigration = (
  tx: TransactionLike,
  app: App,
  authoredTableIds: AuthoredTableIds
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const checksum = generateSchemaChecksum(app)
    const schemaSnapshot = { ...createSchemaSnapshot(app), authoredTableIds: [...authoredTableIds] }

    const versionQuery = `SELECT COALESCE(MAX(version), 0) + 1 as next_version FROM ${systemTable(tx, sovriumMigrationHistory)}`
    const versionResult = yield* executeSQL(tx, versionQuery)
    const nextVersion =
      (versionResult[0] as { next_version: number } | undefined)?.next_version ?? 1

    // Insert migration record. Every value is bound: the snapshot is config
    // text, and config text is never spliced into a statement.
    // NOTE: JSON.stringify is appropriate here - serializing trusted data for storage, not validation
    // @effect-diagnostics effect/preferSchemaOverJson:off
    const schemaJson = JSON.stringify(schemaSnapshot)
    // Applied on the server's clock, which stored names are read against (`table-name-history-service.ts`).
    const insertSQL = `
      INSERT INTO ${systemTable(tx, sovriumMigrationHistory)} (version, checksum, schema, applied_at)
      VALUES ($1, $2, ${jsonTextParam(tx.dialect, 3)}, ${appliedAtParam(tx.dialect, 4)})
    `
    yield* executeSQL(tx, insertSQL, [nextVersion, checksum, schemaJson, Date.now()])
    logDebug('[migrations] migration recorded', { version: String(nextVersion) })
  })

/**
 * Log a rollback operation in the migration log table
 * Records the error reason and marks status as COMPLETED
 */
export const logRollbackOperation = (
  tx: TransactionLike,
  reason: string
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    // The reason is an error message, which can quote config text: bound.
    const insertSQL = `
      INSERT INTO ${systemTable(tx, sovriumMigrationLog)} (operation, reason, status)
      VALUES ('ROLLBACK', $1, 'COMPLETED')
    `
    yield* executeSQL(tx, insertSQL, [reason])
    logDebug('[migrations] rollback operation logged')
  })

/**
 * Store the schema checksum in the system.schema_checksum table
 * Uses a singleton row with id='singleton' to store the current checksum
 */
export const storeSchemaChecksum = (
  tx: TransactionLike,
  app: App
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const checksum = generateSchemaChecksum(app)
    const schemaSnapshot = createSchemaSnapshot(app)

    // NOTE: JSON.stringify serializes the trusted schema snapshot for storage (Effect Schema not needed)
    // @effect-diagnostics effect/preferSchemaOverJson:off
    const fullSchemaJson = JSON.stringify(schemaSnapshot, undefined, 2)

    // Upsert the singleton row (`INSERT ... ON CONFLICT (id)`, on both engines), with the
    // same JSON formatting (2-space indent) as calculateChecksum for consistency.
    const now = nowSqlLiteral(tx.dialect)
    // The formula engine that computed the values this migration left behind
    // (see `formula-engine-version.ts`): stored beside the checksum, so the
    // next boot knows whether they need recomputing although the config did not move.
    const upsertSQL = `
      INSERT INTO ${systemTable(tx, sovriumSchemaChecksum)} (id, checksum, schema, updated_at, formula_engine_version)
      VALUES ('singleton', $1, ${jsonTextParam(tx.dialect, 2)}, ${now}, ${FORMULA_ENGINE_VERSION})
      ON CONFLICT (id)
      DO UPDATE SET checksum = EXCLUDED.checksum, schema = EXCLUDED.schema, updated_at = ${now},
        formula_engine_version = EXCLUDED.formula_engine_version
    `
    yield* executeSQL(tx, upsertSQL, [checksum, fullSchemaJson])
    logDebug('[migrations] schema checksum stored')
  })

/**
 * Retrieve the previous schema from the system.schema_checksum table
 * Returns undefined if no previous schema exists (first migration)
 */
export const getPreviousSchema = (
  tx: TransactionLike
): Effect.Effect<{ readonly tables: readonly object[] } | undefined, SQLExecutionError> =>
  Effect.gen(function* () {
    // The singleton row; the table is guaranteed to exist after Drizzle migrations
    const selectSQL = `SELECT schema FROM ${systemTable(tx, sovriumSchemaChecksum)} WHERE id = 'singleton'`
    const result = yield* executeSQL(tx, selectSQL)

    if (!result || result.length === 0) {
      logDebug('[migrations] no previous schema found')
      return undefined
    }

    // The `schema` column is `jsonb` on PostgreSQL (auto-parsed to an object)
    // but `TEXT` on SQLite (returned verbatim as a JSON string by raw SQL) —
    // normalize so callers always get a parsed `{ tables }` object.
    const schemaData = normalizeStoredSchema(
      (result[0] as { schema?: unknown } | undefined)?.schema
    )
    return schemaData
  })

/**
 * The formula engine version stored beside the checksum, or `undefined` when no
 * migration has completed yet (no singleton row). `0` is the value the column's
 * own migration leaves on a database an earlier binary migrated.
 */
export const getStoredFormulaEngineVersion = (
  tx: TransactionLike
): Effect.Effect<number | undefined, SQLExecutionError> =>
  Effect.gen(function* () {
    const result = yield* executeSQL(
      tx,
      `SELECT formula_engine_version FROM ${systemTable(tx, sovriumSchemaChecksum)} WHERE id = 'singleton'`
    )
    const row = result[0] as { formula_engine_version?: number | string | null } | undefined
    return row === undefined ? undefined : Number(row.formula_engine_version ?? 0)
  })

/**
 * Retrieve the stored checksum from the system.schema_checksum table
 * Returns undefined if no previous checksum exists (first migration)
 * @public
 */
export const getStoredChecksum = (
  tx: TransactionLike
): Effect.Effect<string | undefined, SQLExecutionError> =>
  Effect.gen(function* () {
    // Check if the checksum table exists first (dialect-aware catalog query).
    const tableExistsResult = yield* executeSQL(tx, checksumExistsSql(tx))
    const tableExists = (tableExistsResult[0] as { exists: boolean } | undefined)?.exists

    if (!tableExists) {
      logDebug('[migrations] checksum table does not exist')
      return undefined
    }

    // Retrieve checksum from singleton row
    const selectSQL = `SELECT checksum FROM ${systemTable(tx, sovriumSchemaChecksum)} WHERE id = 'singleton'`
    const result = yield* executeSQL(tx, selectSQL)

    if (!result || result.length === 0) {
      logDebug('[migrations] no stored checksum found')
      return undefined
    }

    const storedChecksum = (result[0] as { checksum: string } | undefined)?.checksum
    return storedChecksum
  })

/**
 * Check if checksum table exists in database
 */
const checksumTableExists = (tx: TransactionLike): Effect.Effect<boolean, SQLExecutionError> =>
  Effect.gen(function* () {
    const tableExistsResult = yield* executeSQL(tx, checksumExistsSql(tx))
    return (tableExistsResult[0] as { exists: boolean } | undefined)?.exists ?? false
  })

/**
 * Retrieve stored checksum and schema from database
 */
const getStoredChecksumData = (
  tx: TransactionLike
): Effect.Effect<
  { checksum: string; schema: { tables: readonly object[] } } | undefined,
  SQLExecutionError
> =>
  Effect.gen(function* () {
    const selectSQL = `SELECT checksum, schema FROM ${systemTable(tx, sovriumSchemaChecksum)} WHERE id = 'singleton'`
    const result = yield* executeSQL(tx, selectSQL)

    if (!result || result.length === 0) {
      return undefined
    }

    const row = result[0] as { checksum: string; schema?: unknown } | undefined
    if (!row) return undefined

    // The `schema` column is `jsonb` on PostgreSQL (auto-parsed to an object)
    // but `TEXT` on SQLite (returned verbatim as a JSON string by raw SQL) —
    // normalize so the checksum validation always sees a parsed `{ tables }`.
    const schema = normalizeStoredSchema(row.schema)
    if (!schema) return undefined
    return { checksum: row.checksum, schema }
  })

/**
 * Validate stored checksum against recalculated checksum from stored schema
 * Detects schema drift or checksum tampering
 * Throws error if mismatch detected
 */
export const validateStoredChecksum = (
  tx: TransactionLike
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const tableExists = yield* checksumTableExists(tx)
    if (!tableExists) {
      logDebug('[migrations] checksum table missing — skipping validation')
      return
    }

    const row = yield* getStoredChecksumData(tx)
    if (!row) {
      logDebug('[migrations] no stored checksum — skipping validation')
      return
    }

    const storedChecksum = row.checksum
    const storedSchema = row.schema
    const recalculatedChecksum = calculateChecksum(storedSchema.tables)

    if (storedChecksum !== recalculatedChecksum) {
      const errorMsg =
        'Schema drift detected: checksum mismatch. The stored checksum does not match the recalculated checksum from the stored schema. This indicates database tampering or corruption.'
      return yield* new SQLExecutionError({
        message: errorMsg,
        sql: 'validateStoredChecksum',
        cause: new Error(errorMsg),
      })
    }

    logDebug('[migrations] checksum validation passed')
  })
