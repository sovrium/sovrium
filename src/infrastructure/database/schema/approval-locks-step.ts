/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approval-lock triggers, brought in line with the automations at every
 * start (`approval-lock-triggers.ts`).
 *
 * The lock lives on exactly the tables a `lock: true` request names. The
 * tables' checksum hashes the tables alone, so a locking request added to an
 * app whose tables did not change would never reach a table migration: the
 * reconciliation therefore runs on every boot, on the fast path too, from the
 * automations.
 *
 * On the fast path it first reads the catalogue OUTSIDE any transaction and
 * compares the lock objects installed with the ones the app wants (their names
 * carry a hash of the relation, the table and the body, so equal names are
 * equal locks). When they agree, as on every boot of an unchanged app, with or
 * without locks, it opens no transaction and writes nothing. Otherwise it drops
 * the surplus and installs the missing in one transaction, which reads the
 * catalogue again under it: of two processes booting at once, the second waits
 * for the first's transaction (SQLite's write lock, PostgreSQL's advisory lock
 * below) and then finds nothing left to do.
 *
 * Only the lock's own objects are ever touched: a catalogue row counts when
 * `isApprovalLockObjectName` holds, never because its name merely contains
 * the word, so a table named `approval_locks` keeps its own triggers.
 *
 * Inside a migration the drop is the pass's first step and the install its
 * last, in the same transaction: the rows the pass rewrites (a formula
 * backfill, the SQLite date normalisation, a table rebuild) are the engine
 * keeping a frozen record's computed values, never refused.
 */

import { SQL } from 'bun'
import { Effect } from 'effect'
import { SchemaInitializationError } from '@/domain/errors/schema-initialization-error'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  freezingTablesOf,
  lockingTablesOf,
} from '@/domain/models/app/automations/actions/approval/approval-record-lock-service'
import { logDebug } from '@/infrastructure/logging/logger'
import {
  approvalLinkLockInstall,
  type LockedLinkEnd,
} from '../generators/approval-link-lock-triggers'
import {
  approvalLockInstall,
  approvalLockPlan,
  dropApprovalLockStatements,
  isApprovalLockObjectName,
  LIST_APPROVAL_LOCK_FUNCTIONS_SQL,
  listApprovalLockTriggersSql,
  type ApprovalLockInstall,
  type ApprovalLockKinds,
  type InstalledLockObject,
  type InstalledLocks,
} from '../generators/approval-lock-triggers'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { detectTableRenames } from '../schema-migration'
import { openSqliteDdlDatabase, sqliteTransactionLike } from '../sql/dialect-ddl'
import { postgresClientOptions } from '../sql/postgres-client-options'
import {
  executeSQL,
  executeSQLStatements,
  postgresTransactionLike,
  tableExists,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { isManyToManyRelationship } from '../sql/sql-field-predicates'
import {
  generateJunctionTableName,
  junctionKeyColumns,
  postgresStoredName,
} from '../sql/sql-junction-tables'
import { executeSchemaInit } from './schema-initializer-execute'
import type { BetterAuthUsersTableRequired } from '../auth/auth-validation'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/** The rows of a catalogue read that are the lock's own objects. */
const lockObjectsOf = (
  tx: TransactionLike,
  rows: readonly unknown[]
): readonly InstalledLockObject[] =>
  rows.flatMap((row) => {
    const { name, relation, schema } = row as Readonly<Record<string, unknown>>
    if (!isApprovalLockObjectName(tx.dialect, String(name))) return []
    return [
      {
        name: String(name),
        ...(relation === undefined ? {} : { relation: String(relation) }),
        schema: String(schema ?? 'public'),
      },
    ]
  })

/** The lock triggers (and, on PostgreSQL, lock functions) the catalogue holds. */
const readInstalled = (tx: TransactionLike): Effect.Effect<InstalledLocks, SQLExecutionError> =>
  Effect.gen(function* () {
    const triggers = lockObjectsOf(
      tx,
      yield* executeSQL(tx, listApprovalLockTriggersSql(tx.dialect))
    )
    const functions =
      tx.dialect === 'sqlite'
        ? []
        : lockObjectsOf(tx, yield* executeSQL(tx, LIST_APPROVAL_LOCK_FUNCTIONS_SQL))
    return { triggers, functions }
  })

/** Drop every approval-lock trigger installed (and, on PostgreSQL, every lock function). */
export const dropEvery = (tx: TransactionLike): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { triggers, functions } = yield* readInstalled(tx)
    yield* executeSQLStatements(tx, dropApprovalLockStatements(tx.dialect, triggers, functions))
  })

/** A table a lock sits on, with what the lock enforces there. */
interface LockedTable {
  readonly table: Table
  readonly kinds: ApprovalLockKinds
}

/**
 * The app tables a locking request names, as declared (an unknown name is
 * skipped), each with what its lock enforces: a record lock, a freeze of the
 * whole table, or both; and whether a freeze holds the records of one
 * organisation alone (`auth.organizations`, on a table not shared).
 */
export const lockedTablesOf = (app: App): readonly LockedTable[] => {
  const tables = app.tables ?? []
  const recordLocked = new Set(lockingTablesOf(app.automations))
  const frozen = new Set(freezingTablesOf(app.automations))
  return [...new Set([...recordLocked, ...frozen])].flatMap((name) => {
    const table = tables.find((candidate) => candidate.name === name)
    return table === undefined
      ? []
      : [
          {
            table,
            kinds: {
              record: recordLocked.has(name),
              table: frozen.has(name),
              ...(belongsToOrganizations(app, name) ? { owned: true } : {}),
            },
          },
        ]
  })
}

/** A link table one or both of whose tables a lock covers, with its locked ends. */
interface LockedLinkTable {
  readonly relation: string
  readonly ends: readonly LockedLinkEnd[]
}

/**
 * The many-to-many link tables joining a locked table to any table (itself
 * included), each once, with the ends a lock covers: linking or unlinking a
 * frozen record is a write to it, whichever side's field it is made on.
 */
export const lockedLinkTablesOf = (app: App): readonly LockedLinkTable[] => {
  const locked = new Map(
    lockedTablesOf(app).map(({ table, kinds }) => [
      table.name,
      { kinds, ...(kinds.owned === true ? { owner: getPhysicalTableName(table) } : {}) },
    ])
  )
  if (locked.size === 0) return []
  const links = (app.tables ?? []).flatMap((table) =>
    table.fields.filter(isManyToManyRelationship).flatMap((field) => {
      const [sourceColumn, relatedColumn] = junctionKeyColumns(table.name, field.relatedTable)
      const ends = [
        { tableName: table.name, column: sourceColumn },
        { tableName: field.relatedTable, column: relatedColumn },
      ].flatMap(({ tableName, column }) => {
        const lock = locked.get(tableName)
        return lock === undefined ? [] : [{ tableName, column, ...lock }]
      })
      return ends.length === 0 ? [] : [{ relation: generateJunctionTableName(table, field), ends }]
    })
  )
  return [...new Map(links.map((link) => [link.relation, link])).values()]
}

/** The locks the app wants, on the tables of it that exist. */
const desiredLocks = (
  tx: TransactionLike,
  app: App
): Effect.Effect<readonly ApprovalLockInstall[], SQLExecutionError> =>
  Effect.gen(function* () {
    const present = yield* Effect.forEach(lockedTablesOf(app), ({ table, kinds }) =>
      Effect.gen(function* () {
        const relation = getPhysicalTableName(table)
        return (yield* tableExists(tx, relation))
          ? [approvalLockInstall(relation, table.name, tx.dialect, kinds)]
          : []
      })
    )
    const linked = yield* Effect.forEach(lockedLinkTablesOf(app), ({ relation, ends }) =>
      Effect.gen(function* () {
        // PostgreSQL keeps 63 characters of a longer name: the catalogue lists that one.
        const stored = tx.dialect === 'sqlite' ? relation : postgresStoredName(relation)
        return (yield* tableExists(tx, stored))
          ? [approvalLinkLockInstall(stored, ends, tx.dialect)]
          : []
      })
    )
    return [...present.flat(), ...linked.flat()]
  })

/** Install the lock triggers on every table a locking request names. */
export const install = (tx: TransactionLike, app: App): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const locks = yield* desiredLocks(tx, app)
    yield* executeSQLStatements(
      tx,
      locks.flatMap((lock) => lock.statements)
    )
  })

/** The statements bringing the installed locks in line with the app's; empty when they agree. */
const planOn = (
  tx: TransactionLike,
  app: App
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.gen(function* () {
    const installed = yield* readInstalled(tx)
    const desired = yield* desiredLocks(tx, app)
    return approvalLockPlan(tx.dialect, installed, desired)
  })

/**
 * PostgreSQL: one boot at a time changes the locks. The key is fixed; the lock
 * is released with the transaction.
 */
const SERIALISE_POSTGRES = 'SELECT pg_advisory_xact_lock(7316102846513920001)'

/** Drop the surplus locks and install the missing ones, on `tx`. */
export const reconcileApprovalLocks = (
  tx: TransactionLike,
  app: App
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect === 'postgres') yield* executeSQL(tx, SERIALISE_POSTGRES)
    const statements = yield* planOn(tx, app)
    yield* executeSQLStatements(tx, statements)
    logDebug('[schema] approval locks reconciled', {
      tables: lockedTablesOf(app)
        .map(({ table }) => table.name)
        .join(', '),
      statements: String(statements.length),
    })
  }).pipe(Effect.withSpan('schema.reconcile-approval-locks'))

/** The reconciliation's plan, read on a connection of its own, outside any transaction. */
const planOutsideTransaction = (
  config: DatabaseDialectConfig,
  app: App
): Effect.Effect<readonly string[], SQLExecutionError> => {
  if (config.dialect === 'sqlite') {
    return Effect.acquireUseRelease(
      Effect.sync(() => openSqliteDdlDatabase(config.path)),
      (db) => planOn(sqliteTransactionLike(db), app),
      (db) => Effect.sync(() => db.close())
    )
  }
  return Effect.acquireUseRelease(
    Effect.sync(() => new SQL(postgresClientOptions(config.databaseUrl, { max: 1 }))),
    (db) => planOn(postgresTransactionLike(db), app),
    // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path.
    (db) => Effect.promise(() => db.close())
  )
}

/**
 * The boot's reconciliation on the fast path: nothing at all when the
 * installed locks already are the wanted ones, otherwise one transaction.
 */
export const reconcileApprovalLocksAtBoot = (
  config: DatabaseDialectConfig,
  app: App
): Effect.Effect<void, SchemaInitializationError | BetterAuthUsersTableRequired> =>
  Effect.gen(function* () {
    const plan = yield* planOutsideTransaction(config, app).pipe(
      Effect.mapError(
        (cause) =>
          new SchemaInitializationError({
            message: `Schema initialization failed: ${cause.message}`,
            cause,
          })
      )
    )
    if (plan.length === 0) return
    yield* executeSchemaInit(config, app.tables ?? [], app, (tx, _tables, stepApp) =>
      reconcileApprovalLocks(tx, stepApp)
    )
  })

/** The approval requests table on each engine. */
const requestsTable = (tx: TransactionLike): string =>
  tx.dialect === 'sqlite'
    ? 'system_automation_approval_requests'
    : 'system.automation_approval_requests'

/** The tables named by requests raised on whole tables, on each engine. */
const requestTablesTable = (tx: TransactionLike): string =>
  tx.dialect === 'sqlite'
    ? 'system_automation_approval_tables'
    : 'system.automation_approval_tables'

/**
 * A table renamed under its `id` carries the requests raised on its records
 * and on it whole: their `record_table`, and the table names a request on
 * whole tables keeps, are rewritten from each old name to the new one.
 */
export const rewriteRenamedTables = (
  tx: TransactionLike,
  tables: readonly Table[],
  previousSchema: { readonly tables: readonly object[] } | undefined,
  authoredIds: AuthoredTableIds
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    [...detectTableRenames(tables, previousSchema, authoredIds)],
    ([oldName, newName]) =>
      Effect.gen(function* () {
        yield* executeSQL(
          tx,
          `UPDATE ${requestsTable(tx)} SET record_table = $1 WHERE record_table = $2`,
          [newName, oldName]
        )
        yield* executeSQL(
          tx,
          `UPDATE ${requestTablesTable(tx)} SET table_name = $1 WHERE table_name = $2`,
          [newName, oldName]
        )
      }),
    { discard: true }
  )
