/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { Effect } from 'effect'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { App } from '@/domain/models/app'

/**
 * `system.postgres_objects`: what the engine itself put on a PostgreSQL
 * database for an app's `postgres` block, so it knows later what is its own
 * to take back.
 *
 * | kind            | name           | detail                                     |
 * |-----------------|----------------|--------------------------------------------|
 * | `extension`     | the extension  | none: the engine CREATED it (an extension   |
 * |                 |                | found installed is adopted, never recorded) |
 * | `type`          | the type       | the declaration, as JSON                   |
 * | `column`        | `table.field`  | the column type the engine converted it to |
 * | `block`         | `checksum`     | the hash of the block last applied         |
 * | `function-role` | the app role   | the database role running its functions    |
 * | `function-context` | the app role, or `#internal` | the context schema         |
 * | `function-fingerprint` | as above | the plan's hash, `:`, the catalogue's hash |
 * | `trigger-role`  | `role`         | the database role running the triggers     |
 * | `trigger-context` | `context`    | the schema holding the trigger functions   |
 * | `trigger`       | the trigger    | the relation it fires on                   |
 * | `trigger-fingerprint` | `triggers` | the plan's hash, `:`, the catalogue's hash |
 *
 * PostgreSQL only, created by the first boot that declares a block, and read
 * on every boot after: a block removed from the config still has its
 * extensions dropped and its columns converted back. It holds no data of a
 * person, only the names of database objects, so a seed reset, an account
 * erasure and an export have nothing to do with it.
 *
 * Earlier releases also wrote `access-method` rows, one per table the block
 * placed in a table access method. The block no longer places tables (the
 * operator's `DATABASE_TABLE_ACCESS_METHOD` does, for the tables it creates),
 * and a table moved before stays where it is, so those rows describe nothing
 * the engine will take back: `forgetRetiredRecordRows` deletes them.
 */
export const POSTGRES_OBJECTS_TABLE = '"system"."postgres_objects"'

const CREATE_RECORD_TABLE = `CREATE TABLE IF NOT EXISTS ${POSTGRES_OBJECTS_TABLE} (
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "detail" TEXT,
  PRIMARY KEY ("kind", "name")
)`

/** The kinds of object the record holds. */
export type PostgresObjectKind =
  | 'extension'
  | 'type'
  | 'column'
  | 'block'
  | 'function-role'
  | 'function-context'
  | 'function-fingerprint'
  | 'trigger-role'
  | 'trigger-context'
  | 'trigger'
  | 'trigger-fingerprint'

/** One row of the record. */
export interface PostgresObjectRow {
  readonly kind: PostgresObjectKind
  readonly name: string
  readonly detail: string | null
}

/** Whether the record table exists on this database. */
export const postgresObjectsRecordExists = (
  tx: TransactionLike
): Effect.Effect<boolean, SQLExecutionError> =>
  executeSQL(tx, `SELECT to_regclass('system.postgres_objects') IS NOT NULL AS "present"`).pipe(
    Effect.map((rows) => (rows[0] as { readonly present?: boolean } | undefined)?.present === true)
  )

/** Create the record table when missing. */
export const ensurePostgresObjectsRecord = (
  tx: TransactionLike
): Effect.Effect<void, SQLExecutionError> => executeSQL(tx, CREATE_RECORD_TABLE).pipe(Effect.asVoid)

/** Every row of the record, or none when the table does not exist. */
export const readPostgresObjects = (
  tx: TransactionLike
): Effect.Effect<readonly PostgresObjectRow[], SQLExecutionError> =>
  Effect.gen(function* () {
    if (!(yield* postgresObjectsRecordExists(tx))) return []
    const rows = yield* executeSQL(
      tx,
      `SELECT "kind", "name", "detail" FROM ${POSTGRES_OBJECTS_TABLE} ORDER BY "kind", "name"`
    )
    return rows as readonly PostgresObjectRow[]
  })

/** Record one object, replacing what was recorded under its kind and name. */
export const recordPostgresObject = (
  tx: TransactionLike,
  row: PostgresObjectRow
): Effect.Effect<void, SQLExecutionError> =>
  executeSQL(
    tx,
    `INSERT INTO ${POSTGRES_OBJECTS_TABLE} ("kind", "name", "detail") VALUES ($1, $2, $3)
     ON CONFLICT ("kind", "name") DO UPDATE SET "detail" = EXCLUDED."detail"`,
    [row.kind, row.name, row.detail]
  ).pipe(Effect.asVoid)

/** Forget one object. */
export const forgetPostgresObject = (
  tx: TransactionLike,
  kind: PostgresObjectKind,
  name: string
): Effect.Effect<void, SQLExecutionError> =>
  executeSQL(tx, `DELETE FROM ${POSTGRES_OBJECTS_TABLE} WHERE "kind" = $1 AND "name" = $2`, [
    kind,
    name,
  ]).pipe(Effect.asVoid)

/**
 * Delete the rows of kinds no release reads any more, so the record only
 * names what the engine would still take back. Idempotent.
 */
export const forgetRetiredRecordRows = (
  tx: TransactionLike
): Effect.Effect<void, SQLExecutionError> =>
  executeSQL(tx, `DELETE FROM ${POSTGRES_OBJECTS_TABLE} WHERE "kind" = 'access-method'`).pipe(
    Effect.asVoid
  )

/** The rows of one kind, by name. */
export const recordedOfKind = (
  rows: readonly PostgresObjectRow[],
  kind: PostgresObjectKind
): ReadonlyMap<string, string | null> =>
  new Map(rows.filter((row) => row.kind === kind).map((row) => [row.name, row.detail]))

/**
 * The hash of an app's `postgres` block, as the record keeps it: the boot
 * whose config hashes the same, and whose tables the stored checksum already
 * matches, has nothing to apply. `undefined` for an app with no block.
 */
export const postgresBlockHash = (app: Pick<App, 'postgres'>): string | undefined =>
  app.postgres === undefined
    ? undefined
    : createHash('sha256').update(JSON.stringify(app.postgres)).digest('hex')

/** The block hash the last migration recorded, or `undefined`. */
export const readRecordedBlockHash = (
  tx: TransactionLike
): Effect.Effect<string | undefined, SQLExecutionError> =>
  readPostgresObjects(tx).pipe(
    Effect.map((rows) => recordedOfKind(rows, 'block').get('checksum') ?? undefined)
  )
