/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console's search entries an erasure removes: hers, whose title is her
 * address, and those of every file and conversation deleted with her account.
 *
 * `_admin_search_index` is derived and never prunes a row whose source is gone,
 * so nothing else removes them. It runs after the deletes: an index rebuild holds
 * the source of each row it writes, in the same order (source, then index), so a
 * rebuild under way writes none of them back.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'

/** The kinds of entry judged by whether what they name still exists, with its table. */
const NAMED_SOURCES = [
  ['file', 'file_storage_metadata'],
  ['conversation', 'ai_conversations'],
] as const

/**
 * Remove them, inside the erasure's transaction. The entries of a kind are read by
 * the index on `(type, entity_id)`, at most the few hundred a rebuild writes, and
 * each source by its primary key.
 */
export async function forgetSearchEntries(
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<void> {
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${dialect.sql.systemTableRef('_admin_search_index')} WHERE type = 'user' AND entity_id = ${userId}`
  )
  for (const [type, table] of NAMED_SOURCES) {
    const source = dialect.sql.systemTableRef(table)
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('_admin_search_index')} AS entry WHERE entry.type = ${type}
            AND NOT EXISTS (SELECT 1 FROM ${source} AS source WHERE source.id = entry.entity_id)`
    )
  }
}
