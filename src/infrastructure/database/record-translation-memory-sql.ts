/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The AI translation step's memory goes with its record: the deletes every path
 * that removes a record for good runs on the transaction that removed it (a
 * permanent delete of one record or of many, a bulk delete on a table keeping no
 * trash, the trash's purge, a retention sweep, an erasure, `sovrium seed`
 * replacing a table's rows). Raw SQL on the caller's transaction handle, every
 * value bound, on both engines. The memory is keyed by the record alone: an
 * instance serves one app, so no app name is part of it.
 */

import { sql } from 'drizzle-orm'
import { FORGET_SLICE } from '@/infrastructure/database/ai-compute-status-sql'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * Delete what the translation step remembered of records removed for good, on
 * the transaction that removed them. A soft delete keeps it, so a restored
 * record is not translated again. The ids go in slices of {@link FORGET_SLICE},
 * as the AI-field statuses do, so an erasure's sweep stays under the drivers'
 * parameter limits.
 */
export const forgetRecordTranslations = async (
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
      sql`DELETE FROM ${dialect.sql.systemTableRef('record_translations')}
          WHERE table_name = ${scope.tableName}
            AND record_id IN (${sql.join(
              slice.map((id) => sql`${String(id)}`),
              sql`, `
            )})`
    )
  }, Promise.resolve())
}

/**
 * Delete everything the translation step remembered of a table's records, on
 * the transaction that removed every row of it (`sovrium seed --mode replace`).
 */
export const forgetTableTranslations = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  tableName: string
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${dialect.sql.systemTableRef('record_translations')}
        WHERE table_name = ${tableName}`
  )
}

/** What the translation step remembered of one field in one language: hashes only. */
interface RememberedTranslation {
  readonly fieldName: string
  readonly language: string
  readonly sourceHash: string
  readonly settingsHash: string
  readonly valueHash: string
}

/**
 * Put back what the translation step remembered of one record's `written`
 * fields and languages as it was (`before`), on the transaction that undoes the
 * write: their rows are deleted, then `before`'s rows of them inserted again. A
 * field and language no row remembered before is remembered by none after.
 */
export const restoreRecordTranslations = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  scope: { readonly tableName: string; readonly recordId: string },
  memory: {
    readonly written: ReadonlyArray<{ readonly fieldName: string; readonly language: string }>
    readonly before: readonly RememberedTranslation[]
  }
): Promise<void> => {
  const table = dialect.sql.systemTableRef('record_translations')
  const isWritten = (row: { readonly fieldName: string; readonly language: string }) =>
    memory.written.some(
      (item) => item.fieldName === row.fieldName && item.language === row.language
    )
  // One statement at a time: they share the undo's one transaction.
  await memory.written.reduce<Promise<void>>(async (previous, item) => {
    await previous
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${table}
          WHERE table_name = ${scope.tableName} AND record_id = ${scope.recordId}
            AND field_name = ${item.fieldName} AND language = ${item.language}`
    )
  }, Promise.resolve())
  await memory.before.filter(isWritten).reduce<Promise<void>>(async (previous, row) => {
    await previous
    await executeRawOn(
      dialect.kind,
      tx,
      sql`INSERT INTO ${table}
            (table_name, record_id, field_name, language, source_hash, settings_hash, value_hash)
          VALUES (${scope.tableName}, ${scope.recordId}, ${row.fieldName}, ${row.language},
            ${row.sourceHash}, ${row.settingsHash}, ${row.valueHash})`
    )
  }, Promise.resolve())
}
