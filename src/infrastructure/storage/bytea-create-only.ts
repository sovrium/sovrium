/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { uploadTargetParts } from '@/application/ports/services/storage-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { organizationColumnSql } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { bucketColumnValue, pinnedCreatedAtSql } from './bytea-adapter'
import { holdFiledUnder } from './filed-write'
import type { UploadTarget } from '@/application/ports/services/storage-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Effect } from 'effect'

/**
 * `byteaUploadIn` that replaces nothing: the catalog row is inserted with
 * `ON CONFLICT DO NOTHING`, and its payload only when the row was new. `taken`
 * when a row is already recorded at `key`, whoever's: its row and its bytes are
 * left as they were. The row and its payload are one transaction: a payload
 * that cannot be written leaves no row behind, so the key is not left held by
 * a file with no bytes. A driver call (`DriverCall`): the failure stays the
 * driver's own, for the caller to map.
 */
export const byteaUploadCreateOnlyIn =
  (client: PortableDb) =>
  (
    key: string,
    content: Uint8Array,
    mimeType: string,
    target: UploadTarget
  ): Effect.Effect<'written' | 'taken', unknown> => {
    const parts = uploadTargetParts(target)
    const { bucket, uploadedById, generatedBy } = parts
    const filename = parts.filename ?? key.split('/').at(-1) ?? key
    const pinned = pinnedCreatedAtSql()
    const filed = organizationColumnSql(parts.organizationId)
    return withPromiseTransaction(
      client,
      async (tx) => {
        await holdFiledUnder(tx, parts.organizationId)
        const inserted = await executeRawOn(
          'postgres',
          tx,
          sql`
        INSERT INTO system.file_storage_metadata
          (key, filename, mime_type, size, storage_provider, store, bucket, uploaded_by_id, generated_by${pinned.column}${filed.column})
        VALUES (${key}, ${filename}, ${mimeType}, ${content.length}, 'bytea', 'bytea', ${bucketColumnValue(bucket)}, ${uploadedById ?? null}, ${generatedBy ?? null}${pinned.value}${filed.value})
        ON CONFLICT (key) DO NOTHING
        RETURNING id
      `
        )
        const row = inserted[0] as { id: string } | undefined
        if (row === undefined) return 'taken' as const
        await executeRawOn(
          'postgres',
          tx,
          sql`
        INSERT INTO system.file_storage_bytea (metadata_id, content)
        VALUES (${row.id}, ${Buffer.from(content.buffer, content.byteOffset, content.byteLength)})
      `
        )
        return 'written' as const
      },
      passThrough
    )
  }

/** The driver's own failure, unchanged: `attemptStorage` maps it. */
const passThrough = (cause: unknown): unknown => cause
