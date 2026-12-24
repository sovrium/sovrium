/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Boot-time reconciliation of the per-table command-palette full-text indexes
 * (the pages command search hardening requirement, [internal ref]).
 *
 * The SQL shapes live in `command-search-fts-ddl.ts`; this module owns WHEN they
 * are applied and how an existing, differently-shaped index is brought forward.
 *
 * ## Why this does not live in `executeMigrationSteps`
 *
 * `initializeSchemaInternal` has a checksum fast path: when `app.tables` is
 * unchanged, the whole migration transaction is skipped. That is correct for
 * table DDL — nothing about the tables changed — but it is exactly wrong for a
 * structure introduced by a BINARY upgrade rather than by a config edit. An
 * existing deployment whose config never changes would take the fast path on
 * every boot and never acquire an index it did not previously have. Reconciling
 * from the caller, after both paths converge, is what makes that case work.
 *
 * ## Why a failure here never fails boot
 *
 * The index is an ACCELERATOR, not the semantics: the query is
 * `FTS candidate ∩ escaped LIKE`, and the repository drops the candidate gate
 * and runs the `LIKE` alone whenever the FTS structures cannot be queried. So a
 * table this reconciler could not index still searches — more slowly, and
 * with mid-word substring recall restored rather than lost. Refusing to start
 * the app over a missing performance index would be a strictly worse outcome
 * than starting it without one, so every per-table failure is logged and
 * stepped over.
 */

import { SQL } from 'bun'
import { Data, Effect } from 'effect'
import { escapeLikeMetacharacters } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { tableHasIdColumn } from '@/domain/models/app/tables/id-column-service'
import { searchableTextColumns } from '@/domain/models/app/tables/searchable-text-columns'
import { declaresTranslatable } from '@/domain/models/app/tables/translatable-field-service'
import { postgresClientOptions } from '@/infrastructure/database/sql/postgres-client-options'
import { logDebug, logWarning } from '@/infrastructure/logging/logger'
import { getBaseTableName, shouldUseView } from '../lookup/lookup-view-generators'
import { openSqliteDdlDatabase, runSqliteSchemaTransaction } from '../sql/dialect-ddl'
import { postgresTransactionLike, type TransactionLike } from '../sql/sql-execution'
import { postgresColumnTypeOf } from '../sql/sql-postgres-column-types'
import {
  isSafeIdentifier,
  pgFtsIndexName,
  pgFtsIndexPrefixFor,
  pgFtsIndexStatement,
  sqliteFtsBackfillStatements,
  sqliteFtsDropStatements,
  sqliteFtsStatements,
  sqliteFtsTriggerIsKeyed,
  sqliteFtsTableName,
  SQLITE_FTS_RECORD_ID_COLUMN,
} from './command-search-fts-ddl'
import { textCastsAreImmutable } from './command-search-fts-immutability'
import { isIndexBeingBuilt } from './index-build-in-progress'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/** One table's resolved index target: what to index, on what, over which columns. */
export interface FtsTarget {
  /** The relation the palette SELECTs from (a view name for view-backed tables). */
  readonly queriedRelation: string
  /**
   * The real table the SQLite triggers and the Postgres index attach to — a
   * view can carry neither.
   */
  readonly physicalTable: string
  readonly columns: readonly string[]
  /** The translatable columns among `columns`: maps, indexed by the text of every language. */
  readonly mapColumns?: readonly string[]
  /** The columns among `columns` a `postgres.columns` entry types: indexed as their text form. */
  readonly castColumns?: readonly string[]
}

/**
 * Resolve every table that has something to index.
 *
 * Tables with no text column are skipped for the same reason the use case skips
 * them: there is nothing to search, and an FTS5 table of zero columns is not
 * even legal. Identifiers are re-checked here so an unexpected name fails closed
 * rather than reaching a DDL string.
 */
export const resolveTargets = (tables: readonly Table[]): readonly FtsTarget[] =>
  tables.flatMap((table): readonly FtsTarget[] => {
    const columns = searchableTextColumns(table.fields)
    if (columns.length === 0) return []
    if (!tableHasIdColumn(table)) return []
    const sanitized = sanitizeTableName(table.name)
    const physicalTable = shouldUseView(table) ? getBaseTableName(sanitized) : sanitized
    if (!isSafeIdentifier(sanitized) || !isSafeIdentifier(physicalTable)) return []
    if (!columns.every(isSafeIdentifier)) return []
    const mapColumns = table.fields
      .filter((field) => columns.includes(field.name) && declaresTranslatable(field))
      .map((field) => field.name)
    const castColumns = table.fields
      .filter((field) => columns.includes(field.name) && postgresColumnTypeOf(field) !== undefined)
      .map((field) => field.name)
    return [
      {
        queriedRelation: sanitized,
        physicalTable,
        columns,
        ...(mapColumns.length > 0 && { mapColumns }),
        ...(castColumns.length > 0 && { castColumns }),
      },
    ]
  })

/** Run one statement, discarding its rows. */
const exec = (tx: TransactionLike, statement: string): Promise<unknown> => tx.unsafe(statement)

// ─── SQLite ──────────────────────────────────────────────────────────────────

/**
 * The column names of an existing FTS5 mirror, or `[]` when it does not exist.
 *
 * `PRAGMA table_info` works on a virtual table and returns nothing for a missing
 * one, so a single probe answers both "does it exist" and "is it still the right
 * shape" — which is the whole reconciliation decision.
 */
const sqliteFtsColumns = async (tx: TransactionLike, ftsTable: string): Promise<string[]> => {
  const rows = (await tx.unsafe(`PRAGMA table_info("${ftsTable}")`)) as readonly {
    readonly name?: unknown
  }[]
  return rows.map((row) => String(row.name))
}

/**
 * Whether `physicalTable`'s `id` is SQLite's rowid — its sole `INTEGER PRIMARY
 * KEY` — so a mirror entry can be written under the record's own id.
 */
const sqliteIdIsRowid = async (tx: TransactionLike, physicalTable: string): Promise<boolean> => {
  const rows = (await tx.unsafe(`PRAGMA table_info("${physicalTable}")`)) as readonly {
    readonly name?: unknown
    readonly type?: unknown
    readonly pk?: unknown
  }[]
  const keyColumns = rows.filter((row) => Number(row.pk) > 0)
  return (
    keyColumns.length === 1 &&
    keyColumns[0]?.name === 'id' &&
    String(keyColumns[0]?.type).toUpperCase() === 'INTEGER'
  )
}

/** The SQL of one of an existing mirror's triggers, or `''` when it has none. */
const sqliteTriggerSql = async (tx: TransactionLike, trigger: string): Promise<string> => {
  const rows = (await tx.unsafe(
    `SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = $1`,
    [trigger]
  )) as readonly { readonly sql?: unknown }[]
  return rows.length > 0 ? String(rows[0]?.sql ?? '') : ''
}

/**
 * Create or repair one table's FTS5 mirror.
 *
 * Returns without touching anything when the mirror already carries exactly the
 * expected columns and its triggers already address entries by key — the common
 * case on every boot after the first, and the reason this is not an
 * unconditional drop-and-rebuild of every index at start. A mirror an earlier
 * binary built, whose triggers searched the whole index on every write, is
 * rebuilt once.
 */
const reconcileSqliteTarget = async (tx: TransactionLike, target: FtsTarget): Promise<void> => {
  const ftsTable = sqliteFtsTableName(target.queriedRelation)
  const expected = [SQLITE_FTS_RECORD_ID_COLUMN, ...target.columns]
  const existing = await sqliteFtsColumns(tx, ftsTable)

  const sameColumns =
    existing.length === expected.length && expected.every((column, i) => existing[i] === column)
  if (sameColumns && sqliteFtsTriggerIsKeyed(await sqliteTriggerSql(tx, `${ftsTable}_ad`))) return

  // A shape change means the mirror indexes the wrong columns; there is no
  // ALTER for an FTS5 table, so it is rebuilt. `existing.length > 0` keeps the
  // drop off the first-creation path, where there is nothing to drop.
  if (existing.length > 0) {
    for (const statement of sqliteFtsDropStatements(target.queriedRelation)) {
      await exec(tx, statement)
    }
  }

  const input = { ...target, idIsRowid: await sqliteIdIsRowid(tx, target.physicalTable) }
  // Rows written before the triggers existed are invisible to them, so the
  // mirror is seeded from the table itself.
  for (const statement of [...sqliteFtsStatements(input), ...sqliteFtsBackfillStatements(input)]) {
    await exec(tx, statement)
  }
}

// ─── PostgreSQL ──────────────────────────────────────────────────────────────

/**
 * Index names on the target's PHYSICAL table that belong to this feature's
 * reserved namespace — the table the index is built on (a view carries none).
 *
 * The `_` in the prefix is escaped because it is a LIKE wildcard: unescaped,
 * `cs_fts_notes_%` would also match names this module did not create, and this
 * list is a DROP list. The relation name is already constrained to
 * `^[a-z][a-z0-9_]*$`, so {@link escapeLikeMetacharacters} is defence in depth
 * — but a DROP list is exactly where defence in depth is worth its keystrokes.
 * Both values are bound; the LIKE escape still applies to a bound pattern.
 */
const pgObsoleteIndexNames = async (
  tx: TransactionLike,
  target: FtsTarget
): Promise<readonly string[]> => {
  const prefix = escapeLikeMetacharacters(pgFtsIndexPrefixFor(target.queriedRelation))
  const keep = pgFtsIndexName(
    target.queriedRelation,
    target.columns,
    target.mapColumns,
    target.castColumns
  )
  const rows = (await tx.unsafe(
    `SELECT c.relname AS indexname, i.indisvalid AS valid
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_class t ON t.oid = i.indrelid
     WHERE t.relname = $1 AND c.relname LIKE $2 ESCAPE '\\'`,
    [target.physicalTable, `${prefix}%`]
  )) as readonly { readonly indexname?: unknown; readonly valid?: unknown }[]
  // The wanted name is kept only usable: an unusable one is a build a stop cut off.
  return rows
    .filter((row) => String(row.indexname) !== keep || (row.valid !== true && row.valid !== 't'))
    .map((row) => String(row.indexname))
}

/**
 * Create one table's GIN expression index, dropping any earlier one built over a
 * different column set.
 *
 * The index NAME encodes the column set (see `pgFtsIndexName`), so the create is
 * a genuine no-op once the shape is settled — a GIN rebuild on every restart
 * would be a real cost on a large table, and the digest is what avoids it.
 */
const reconcilePostgresTarget = async (tx: TransactionLike, target: FtsTarget): Promise<void> => {
  // A table another session is building an index on is left to it (`index-build-in-progress.ts`).
  if (await isIndexBeingBuilt((sql, params) => tx.unsafe(sql, params), target.physicalTable)) return
  for (const name of await pgObsoleteIndexNames(tx, target)) {
    await exec(tx, `DROP INDEX IF EXISTS "${name}"`)
  }
  // A typed column whose text form is not IMMUTABLE (a range, an enum) cannot be
  // indexed: the palette searches that table with the same expression, unindexed.
  if (!(await textCastsAreImmutable(tx, target.physicalTable, target.castColumns ?? []))) return
  await exec(tx, pgFtsIndexStatement(target))
}

// ─── Entry point ─────────────────────────────────────────────────────────────

/** The savepoint each Postgres target runs under; reused, since targets run one at a time. */
const PG_TARGET_SAVEPOINT = 'cs_fts_target'

/**
 * Degrade, never fail boot — the palette falls back to the plain escaped LIKE
 * for this table. See the module header.
 */
const warnUnreconciled = (target: FtsTarget, error: unknown): void =>
  logWarning(
    `[command-search] could not reconcile the search index for "${target.queriedRelation}" — the palette will fall back to an unindexed scan for it: ${String(error)}`
  )

/**
 * Reconcile one Postgres target, leaving the transaction usable whatever happens.
 *
 * On Postgres a failed statement aborts the whole transaction: every later
 * statement is refused until it ends, so a JS `catch` alone isolates nothing and
 * one bad target would cost every target after it its index (and roll back the
 * ones before it at commit). Each target therefore runs under a savepoint, and a
 * failure rolls back to it before being reported. SQLite keeps the transaction
 * usable after a failed statement, so its branch needs no savepoint.
 */
const reconcilePostgresTargetIsolated = async (
  tx: TransactionLike,
  target: FtsTarget
): Promise<void> => {
  await exec(tx, `SAVEPOINT ${PG_TARGET_SAVEPOINT}`)
  try {
    await reconcilePostgresTarget(tx, target)
    await exec(tx, `RELEASE SAVEPOINT ${PG_TARGET_SAVEPOINT}`)
  } catch (error) {
    // The rollback can fail too — a connection lost mid-target is the realistic
    // case. The target's own failure is the cause worth reporting, so it is kept
    // and the rollback failure is appended rather than thrown in its place.
    const rollbackFailure = await exec(tx, `ROLLBACK TO SAVEPOINT ${PG_TARGET_SAVEPOINT}`).then(
      () => undefined,
      (cause: unknown) => ({ cause })
    )
    warnUnreconciled(
      target,
      rollbackFailure === undefined
        ? error
        : `${String(error)} (rolling back to the savepoint also failed, so the remaining targets cannot be reconciled on this transaction: ${String(rollbackFailure.cause)})`
    )
  }
}

/** Reconcile every target on one open transaction, isolating per-table failures. */
const reconcileAll = async (
  tx: TransactionLike,
  targets: readonly FtsTarget[],
  dialect: 'postgres' | 'sqlite'
): Promise<void> => {
  for (const target of targets) {
    try {
      await (dialect === 'sqlite'
        ? reconcileSqliteTarget(tx, target)
        : reconcilePostgresTargetIsolated(tx, target))
    } catch (error) {
      warnUnreconciled(target, error)
    }
  }
}

/**
 * Ensure every searchable table carries its command-palette full-text index.
 *
 * Called from `initializeSchemaInternal` AFTER the migration decision, on both
 * the migrated and the checksum-skipped path, in its own short transaction.
 * Idempotent: a second call with an unchanged schema issues no DDL at all.
 */
/**
 * Tagged wrapper for a failed reconciliation transaction. Never escapes this
 * module — the caller degrades to a logged warning — but tagging keeps the
 * Effect error channel distinct and preserves the original failure as `cause`.
 */
class CommandSearchFtsReconciliationError extends Data.TaggedError(
  'CommandSearchFtsReconciliationError'
)<{
  readonly cause: unknown
}> {}

export const reconcileCommandSearchIndexes = (
  dialectConfig: Readonly<DatabaseDialectConfig>,
  tables: readonly Table[]
): Effect.Effect<void, never> =>
  Effect.gen(function* () {
    const targets = resolveTargets(tables)
    if (targets.length === 0) return

    yield* Effect.tryPromise({
      try: async () => {
        if (dialectConfig.dialect === 'sqlite') {
          const sqliteDb = openSqliteDdlDatabase(dialectConfig.path)
          try {
            await runSqliteSchemaTransaction(sqliteDb, (tx) => reconcileAll(tx, targets, 'sqlite'))
          } finally {
            sqliteDb.close()
          }
          return
        }
        const client = new SQL(postgresClientOptions(dialectConfig.databaseUrl, { max: 1 }))
        try {
          await client.begin(async (tx) => {
            await reconcileAll(postgresTransactionLike(tx), targets, 'postgres')
          })
        } finally {
          await client.close()
        }
      },
      catch: (error) => new CommandSearchFtsReconciliationError({ cause: error }),
    }).pipe(
      // The transaction itself failing (a closed database, a lock) is the same
      // class of problem as one table failing: the search still works, unindexed.
      Effect.catch((error) =>
        Effect.sync(() =>
          logWarning(
            `[command-search] search-index reconciliation was skipped — the palette will fall back to unindexed scans: ${String(error.cause)}`
          )
        )
      )
    )

    logDebug('[command-search] search indexes reconciled', {
      tables: targets.map((target) => target.queriedRelation).join(', '),
    })
  })
