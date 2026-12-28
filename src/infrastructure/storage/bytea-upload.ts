/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import {
  storageObjectNotFound,
  uploadTargetParts,
} from '@/application/ports/services/storage-service'
import { type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { organizationColumnSql } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { bucketColumnValue, pinnedCreatedAtSql } from './bytea-adapter'
import { holdFiledUnder } from './filed-write'
import { oweByteDeletes } from './owed-ledger'
import type { UploadTarget } from '@/application/ports/services/storage-service'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

/**
 * The database a replacing bytea write runs in: anything that opens a
 * transaction. The `Database` service's client in
 * production; a test hands {@link byteaUploadIn} a handle whose payload statement fails.
 */
export interface ByteaTransactor {
  readonly transaction: <T>(run: (tx: PortableQueries) => Promise<T>) => Promise<T>
}

/** Bytes another provider keeps: the store they are on, and the customer organisation of the file, if any. */
interface ForeignBytes {
  readonly store: string
  readonly organizationId: string | null
}

/**
 * Where another provider wrote the bytes of `key`'s settled row, locked for the
 * replace: once replaced here, those bytes are no row's, so their delete is
 * owed there ({@link oweByteDeletes}). `undefined` for a free key, a database row, or a
 * row that recorded no store.
 */
const foreignBytesAt = async (tx: RawSqlRunner, key: string): Promise<ForeignBytes | undefined> => {
  const rows = (await executeRawOn(
    'postgres',
    tx,
    sql`SELECT store, organization_id FROM system.file_storage_metadata
        WHERE key = ${key} AND store IS NOT NULL AND store <> 'bytea'
          AND storage_provider NOT LIKE 'claim:%'
        FOR UPDATE`
  )) as readonly { readonly store: string; readonly organization_id: string | null }[]
  const [row] = rows
  return row === undefined ? undefined : { store: row.store, organizationId: row.organization_id }
}

/** The file another organisation wrote at this key meanwhile is not replaced either. */
const sameOrganization = (organizationId: string | undefined) =>
  organizationId === undefined
    ? sql.empty()
    : sql` AND coalesce(file_storage_metadata.organization_id, ${organizationId}) = ${organizationId}`

/**
 * Upsert a file: write metadata row (or update on key conflict) and
 * upsert binary content keyed by the resulting metadata id, in ONE
 * transaction — a payload that cannot be written leaves the previous row and
 * bytes as they were, and no row at all for a key that was free.
 *
 * The target's `uploadedById` names the person behind the write, and is recorded
 * only when the key is new. An overwrite replaces the bytes but never the
 * uploader: re-recording it would hand the object to whoever wrote last, who
 * could then delete it under the owner rule, and an unattributed road would
 * strip it of the owner erasure finds it by.
 */
export const byteaUploadIn =
  (database: ByteaTransactor) =>
  async (
    key: string,
    content: Uint8Array,
    mimeType: string,
    target: UploadTarget
  ): Promise<void> => {
    const parts = uploadTargetParts(target)
    const { bucket, uploadedById, generatedBy } = parts
    const filename = parts.filename ?? key.split('/').at(-1) ?? key
    const pinned = pinnedCreatedAtSql()
    const filed = organizationColumnSql(parts.organizationId)

    await database.transaction(async (tx) => {
      await holdFiledUnder(tx, parts.organizationId)
      const foreign = await foreignBytesAt(tx, key)
      const result = await executeRawOn(
        'postgres',
        tx,
        sql`
        INSERT INTO system.file_storage_metadata
          (key, filename, mime_type, size, storage_provider, store, bucket, uploaded_by_id, generated_by${pinned.column}${filed.column})
        VALUES (${key}, ${filename}, ${mimeType}, ${content.length}, 'bytea', 'bytea', ${bucketColumnValue(bucket)}, ${uploadedById ?? null}, ${generatedBy ?? null}${pinned.value}${filed.value})
        ON CONFLICT (key) DO UPDATE SET
          filename = EXCLUDED.filename,
          mime_type = EXCLUDED.mime_type,
          size = EXCLUDED.size,
          storage_provider = EXCLUDED.storage_provider,
          store = EXCLUDED.store
        WHERE file_storage_metadata.bucket IS NOT DISTINCT FROM EXCLUDED.bucket${sameOrganization(parts.organizationId)}
        RETURNING id
      `
      )

      // `bucket` is no longer in the SET list, and the guarded `DO UPDATE` skips the
      // row entirely when the recorded owner disagrees — so a rebind writes nothing
      // and RETURNING is empty. `IS NOT DISTINCT FROM` rather than `=` so that a
      // NULL binding matches only another NULL. See {@link bucketBindingPermitsWrite}.
      //
      // The content upsert below is deliberately downstream of this: refusing here
      // means the stored bytes are never touched.
      const row = result[0] as { id: string } | undefined
      if (!row) {
        // Shaped as not-found so the route answers 404 and never distinguishes
        // "owned by another bucket" from "absent" (S1 anti-enumeration).
        throw storageObjectNotFound(key)
      }

      // A view of the bytes, not a copy: the file is held once.
      await executeRawOn(
        'postgres',
        tx,
        sql`
        INSERT INTO system.file_storage_bytea (metadata_id, content)
        VALUES (${row.id}, ${Buffer.from(content.buffer, content.byteOffset, content.byteLength)})
        ON CONFLICT (metadata_id) DO UPDATE SET
          content = EXCLUDED.content,
          write_count = file_storage_bytea.write_count + 1
      `
      )
      // In the replace's transaction: the bytes are owed, or the file is not replaced.
      if (foreign !== undefined) await oweByteDeletes(tx, foreign.store, [key], foreign)
    })
  }
