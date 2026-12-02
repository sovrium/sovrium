/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record removed for good takes its values out of the activity log: every
 * path that removes a record for good (a permanent delete of one record or of
 * many, a bulk delete on a table keeping no trash, the trash's purge, a
 * retention sweep, an erasure, an undone run's create, `sovrium seed`
 * replacing a table's rows) blanks `before` and `after` on each entry of that
 * record, on the transaction that removed it. The entries stay, naming the
 * action, the person, the time and the record; every other key of an entry is
 * kept as written. A soft delete keeps the whole trail: its restore reads it.
 * Entries of other records are never touched. Raw SQL on the caller's
 * transaction handle, every value bound, on both engines.
 *
 * The records the database deletes with it, through a link declared to cascade,
 * are removed for good too: {@link forgetCascadedActivityValues} reads them
 * before the delete and blanks their entries the same way. A record whose link
 * is only cleared, or which refuses the delete, keeps its trail.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { FORGET_SLICE } from '@/infrastructure/database/ai-compute-status-sql'
import {
  readCascadeClosure,
  type RemovedRows,
} from '@/infrastructure/database/record-cascade-closure-sql'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * The statement blanking the value sides of the entries `where` selects. The
 * two keys are written in the statement itself, never a caller's value.
 */
const blankValueSides = (dialect: Dialect, where: SQL): SQL =>
  dialect.kind === 'postgres'
    ? sql`UPDATE ${dialect.sql.systemTableRef('activity_logs')} SET changes = changes - 'before' - 'after'
          WHERE ${where}
            AND (changes -> 'before' IS NOT NULL OR changes -> 'after' IS NOT NULL)`
    : sql`UPDATE ${dialect.sql.systemTableRef('activity_logs')} SET changes = json_remove(changes, '$.before', '$.after')
          WHERE ${where}
            AND (json_type(changes, '$.before') IS NOT NULL
              OR json_type(changes, '$.after') IS NOT NULL)`

/**
 * Blank the values the activity entries of records removed for good hold, on
 * the transaction that removed them. The ids go in slices of
 * {@link FORGET_SLICE}, as the AI-field statuses do, so an erasure's sweep
 * stays under the drivers' parameter limits.
 */
export const forgetRecordActivityValues = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  scope: { readonly tableName: string },
  recordIds: readonly unknown[]
): Promise<void> => {
  const slices = Array.from({ length: Math.ceil(recordIds.length / FORGET_SLICE) }, (_, i) =>
    recordIds.slice(i * FORGET_SLICE, (i + 1) * FORGET_SLICE)
  )
  await slices.reduce<Promise<void>>(async (previous, slice) => {
    await previous
    await executeRawOn(
      dialect.kind,
      tx,
      blankValueSides(
        dialect,
        sql`table_name = ${scope.tableName}
            AND record_id IN (${sql.join(
              slice.map((id) => sql`${String(id)}`),
              sql`, `
            )})`
      )
    )
  }, Promise.resolve())
}

/**
 * Blank the values every activity entry of a table holds, on the transaction
 * that removed every row of it (`sovrium seed --mode replace`).
 */
export const forgetTableActivityValues = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  tableName: string
): Promise<void> => {
  await executeRawOn(dialect.kind, tx, blankValueSides(dialect, sql`table_name = ${tableName}`))
}

/**
 * Blank the values held by the activity entries of every record the database
 * deletes with the rows of `tableName` that `rows` names, at every level of
 * the cascade. Called on the delete's transaction BEFORE the delete: once it
 * ran, those records are gone and nothing names them. An entry names its table
 * as the app does, so each logged name is matched through the same sanitising
 * the database names go through.
 */
export const forgetCascadedActivityValues = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  tableName: string,
  rows: RemovedRows
): Promise<void> => {
  const reached = await readCascadeClosure({ tx, dialect }, tableName, rows)
  if (reached.size === 0) return
  const logged = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT table_name FROM ${dialect.sql.systemTableRef('activity_logs')}`
  )
  const targets = logged.flatMap((row) => {
    const name = String(row['table_name'])
    const ids = reached.get(sanitizeTableName(name))
    return ids === undefined ? [] : [{ name, ids: [...ids] }]
  })
  await targets.reduce<Promise<void>>(async (previous, { name, ids }) => {
    await previous
    await forgetRecordActivityValues(tx, dialect, { tableName: name }, ids)
  }, Promise.resolve())
}
