/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The erased records as the run index names them.
 *
 * An erasure collects its records by the table's relation (`desk_notes`), the
 * name its queries read. The run index (`system.automation_run_refs`) names a
 * table as the config writes it (`Desk Notes`), so a lookup by the relation
 * name finds nothing for a table whose name holds capitals or spaces. Every
 * name the index holds is matched through the same sanitising instead, as the
 * write journal and the approval requests already are.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { isNamingRef } from '@/domain/models/app/automations/run-named-people-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { ErasedRecords } from './account-purge-runs'
import type { TransactionOn } from './drizzle/layer'

/**
 * `records` re-keyed by the names `indexed` holds: each indexed name whose
 * relation `records` holds takes that relation's ids. Two indexed spellings of
 * one relation (`Desk Notes`, `desk_notes`) each take them.
 */
export const keyedByIndexedName = (
  indexed: readonly string[],
  records: ErasedRecords
): ErasedRecords =>
  new Map(
    // The people a run names stand in the same index, under names that are no table's.
    [...new Set(indexed)]
      .filter((name) => !isNamingRef(name))
      .flatMap((name) => {
        const ids = records.get(sanitizeTableName(name))
        return ids === undefined ? [] : [[name, ids] as const]
      })
  )

/** `records` keyed by the table names the run index holds (see the module header). */
export const asRunIndexNames = async (
  { tx, dialect }: TransactionOn,
  records: ErasedRecords
): Promise<ErasedRecords> => {
  if (records.size === 0) return records
  const stored = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT table_name FROM ${dialect.sql.systemTableRef('automation_run_refs')}`
  )
  return keyedByIndexedName(
    stored.map((row) => String(row['table_name'] ?? '')),
    records
  )
}
