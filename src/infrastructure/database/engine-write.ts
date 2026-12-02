/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write the engine makes to keep a value derived, not to change content (an
 * AI field's write-back), which a record frozen by an approval lock must not
 * refuse (`approval-lock-triggers.ts`).
 *
 * PostgreSQL: the transaction sets the transaction-local setting the lock
 * function reads, so every later statement of THIS transaction passes the
 * lock, and nothing outside it does; and the upkeep marker, so no trigger the
 * app declared fires for it. SQLite has no session setting a trigger
 * can read: the relation's lock triggers are set aside for the write and put
 * back as they were, inside the same transaction.
 */

import { sql } from 'drizzle-orm'
import {
  ENGINE_WRITE_SETTING,
  isApprovalLockObjectName,
} from '@/infrastructure/database/generators/approval-lock-triggers'
import { getBaseTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { UPKEEP_SETTING } from '@/infrastructure/database/schema/postgres-triggers-ddl'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

type Runner = Parameters<typeof executeRawOn>[1]

/**
 * PostgreSQL: the engine's write marker, which an approval lock lets through,
 * and its upkeep marker, which every trigger an app declares in its `postgres`
 * block reads in its `WHEN` (`postgres-triggers-ddl.ts`): an engine write for
 * its own upkeep fires none of them. Both transaction-local.
 */
const markEngineWrite = (tx: Runner): Promise<unknown> =>
  executeRawOn(
    'postgres',
    tx,
    sql`SELECT set_config(${ENGINE_WRITE_SETTING}, 'on', true), set_config(${UPKEEP_SETTING}, 'on', true)`
  )

/**
 * Set the upkeep marker alone for the rest of `tx`: no trigger the app
 * declared fires in it, and an approval lock still judges it. A record's
 * permanent delete takes it, so a link the database empties on another table
 * fires no trigger that could stop the erasure. PostgreSQL only: SQLite runs
 * no declared trigger.
 *
 * The marker lasts to the end of the OUTERMOST transaction, not of the delete:
 * a write made after it in the same transaction fires no declared trigger
 * either. Every caller's delete is the last statement it makes on an app
 * table; a unit that deletes for good and then writes a record must put the
 * marker back to empty in between.
 */
export const markUpkeep = async (dialect: DatabaseDialect, tx: Runner): Promise<void> => {
  if (dialect !== 'postgres') return
  await executeRawOn('postgres', tx, sql`SELECT set_config(${UPKEEP_SETTING}, 'on', true)`)
}

/**
 * Run `write` on `tx` as an engine write on `relation` (the table's name, or
 * its view's: SQLite sets aside the lock of the base table behind a view). `tx` must be a
 * transaction: the setting (PostgreSQL) and the triggers set aside (SQLite)
 * last for it alone.
 */
export const asEngineWrite = async <A>(
  dialect: DatabaseDialect,
  tx: Runner,
  relation: string,
  write: () => Promise<A>
): Promise<A> => {
  if (dialect === 'postgres') {
    await markEngineWrite(tx)
    return write()
  }
  // A view-backed table's rows, and its lock, live on its base table: a write
  // through the view reaches them by the view's own INSTEAD OF trigger.
  const views = await executeRawOn(
    dialect,
    tx,
    sql`SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = ${relation}`
  )
  const physical = views.length > 0 ? getBaseTableName(relation) : relation
  return withLockTriggersAside(
    tx,
    sql`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ${physical}`,
    write
  )
}

/**
 * SQLite: run `write` with the lock triggers `catalogue` lists set aside, and
 * put them back as they were, inside the caller's transaction.
 */
const withLockTriggersAside = async <A>(
  tx: Runner,
  catalogue: ReturnType<typeof sql>,
  write: () => Promise<A>
): Promise<A> => {
  const dialect = 'sqlite' as const
  const triggers = (await executeRawOn(dialect, tx, catalogue)).filter((trigger) =>
    isApprovalLockObjectName(dialect, String(trigger['name']))
  )
  await triggers.reduce<Promise<unknown>>(async (previous, trigger) => {
    await previous
    return executeRawOn(
      dialect,
      tx,
      sql`DROP TRIGGER IF EXISTS ${sql.identifier(String(trigger['name']))}`
    )
  }, Promise.resolve(undefined))
  const result = await write()
  await triggers.reduce<Promise<unknown>>(async (previous, trigger) => {
    await previous
    return executeRawOn(
      dialect,
      tx,
      // sql-literal: ddl -- the trigger's own statement as the catalogue holds it, which the lock generator wrote
      sql.raw(String(trigger['sql']))
    )
  }, Promise.resolve(undefined))
  return result
}

/**
 * Run `write` on `tx` with every approval lock passed, whatever table it
 * writes: an account erasure (GDPR Art. 17), which a frozen table never
 * refuses. A request freezing a table keeps waiting through it. PostgreSQL
 * sets the transaction-local setting the lock functions read; SQLite sets
 * every lock trigger aside and puts it back, inside the transaction.
 */
export const asEngineTransaction = async <A>(
  dialect: DatabaseDialect,
  tx: Runner,
  write: () => Promise<A>
): Promise<A> => {
  if (dialect === 'postgres') {
    await markEngineWrite(tx)
    return write()
  }
  return withLockTriggersAside(
    tx,
    sql`SELECT name, sql FROM sqlite_master WHERE type = 'trigger'`,
    write
  )
}
