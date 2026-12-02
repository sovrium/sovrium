/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bytes the storage catalogue records, the figure `STORAGE_MAX_TOTAL_SIZE`
 * counts against.
 *
 * A stored file counts wherever its record says it is: a file kept in the
 * database before the app moved to S3 still takes room the host keeps, so it
 * is counted by every provider, once. An upload still in flight (a claim row)
 * is not a stored file and is left out, as the stores' own measures leave it
 * out.
 */

import { and, ne, sql } from 'drizzle-orm'
import { toFiniteCount } from '@/domain/kernel/sql/count-coercion'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { notClaimed } from './catalog-claim'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The recorded size of every stored file, whatever store its record names;
 * with `besides`, only the files whose record names another store than it (a
 * store that measures its own files adds this to its own measure).
 */
export const catalogueStoredBytes = async (
  client: PortableDb,
  besides?: string
): Promise<number> => {
  const files = fileStorageMetadataTable()
  const rows = await client
    .select({ total: sql<unknown>`coalesce(sum(${files.size}), 0)` })
    .from(files)
    .where(
      besides === undefined ? notClaimed() : and(notClaimed(), ne(files.storageProvider, besides))
    )
  // A driver answers a bigint sum as text.
  return toFiniteCount(rows[0]?.total)
}
