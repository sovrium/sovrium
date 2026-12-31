/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { text, integer, blob, index, primaryKey } from 'drizzle-orm/sqlite-core'
import { users } from './auth-tables'
import { systemTable } from './table-helpers'

/**
 * Storage tables — sqlite-core mirror of `schema/storage.ts`.
 *
 * The pg-core `bytea` custom column type (used for `file_storage_bytea.content`)
 * maps to a SQLite `blob({ mode: 'buffer' })` column — both surface a `Buffer`
 * to the application layer.
 */

/**
 * File Storage Metadata Table
 *
 * Metadata for files across all storage backends (S3, local, bytea/blob).
 */
export const fileStorageMetadata = systemTable(
  'file_storage_metadata',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    key: text('key').notNull().unique(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    size: integer('size').notNull(),
    storageProvider: text('storage_provider').notNull(),
    storagePath: text('storage_path'),
    /**
     * The declared bucket this object belongs to, or NULL when the writer
     * declined to attribute one (see `UNATTRIBUTED_BUCKET`).
     *
     * Storage keys are FLAT — every bucket addresses the same physical
     * keyspace — so this column is the only thing that binds an object to the
     * bucket whose permission block guards it. Reads and deletes that name a
     * bucket compare against it and refuse on mismatch, which is what stops a
     * caller reaching an admin-only object through a sibling public bucket.
     */
    bucket: text('bucket'),
    uploadedById: text('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
    /**
     * The automation that generated this object (its name), or NULL when no
     * automation did — a person's upload, a seed, a form. Recorded only when
     * the key is new: a document output may overwrite an object only when
     * this names its own automation, so one automation never replaces a file
     * another one, or a person, wrote.
     */
    generatedBy: text('generated_by'),
    /**
     * The store the bytes were written to, as `store-identity.ts` names it
     * (`local:<directory>`, `s3:<host>/<bucket>`, `bytea`), never a
     * credential: a delete after a change of store is owed where the bytes
     * are. NULL on a row written before it was recorded.
     */
    store: text('store'),
    tableName: text('table_name'),
    recordId: text('record_id'),
    fieldName: text('field_name'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    organizationId: text('organization_id'),
  },
  (table) => [
    index('file_storage_metadata_key_idx').on(table.key),
    index('file_storage_metadata_table_record_idx').on(table.tableName, table.recordId),
    index('file_storage_metadata_uploadedById_idx').on(table.uploadedById),
    index('file_storage_metadata_bucket_idx').on(table.bucket),
    // One organisation's rows; empty in an app serving no customer organisations.
    index('file_storage_metadata_organization_idx')
      .on(table.organizationId)
      .where(sql`organization_id IS NOT NULL`),
  ]
)

/**
 * File Storage Blob Table
 *
 * SQLite blob content storage (fallback when S3/local not configured) —
 * mirror of the pg-core `bytea` content column. References
 * file_storage_metadata for metadata.
 * @public Live schema, reached only by drizzle-kit through the string path in
 * `drizzle.config.ts` — a consumer no TypeScript import can express. It has no
 * TS importer because no dialect-branching caller needs the SQLite object yet.
 * Deleting it would drop the table from the next generated SQLite migration.
 */
export const fileStorageBytea = systemTable('file_storage_bytea', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  metadataId: text('metadata_id')
    .notNull()
    .references(() => fileStorageMetadata.id, { onDelete: 'cascade' })
    .unique(),
  content: blob('content', { mode: 'buffer' }).notNull(),
  /**
   * Bumped by the very statement that replaces `content`: the object's identity
   * for a paused run's fingerprint, which changes with every write of the bytes.
   */
  writeCount: integer('write_count').notNull().default(1),
})

/**
 * Owed Object Deletes — sqlite-core mirror of `schema/storage.ts`'s
 * `owed_object_deletes`: the keys whose bytes are owed a delete.
 */
export const owedObjectDeletes = systemTable(
  'owed_object_deletes',
  {
    store: text('store').notNull(),
    key: text('key').notNull(),
    token: text('token').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    notBefore: integer('not_before', { mode: 'timestamp_ms' }),
    organizationId: text('organization_id'),
  },
  (table) => [primaryKey({ columns: [table.store, table.key] })]
)

/**
 * Replace Holds — sqlite-core mirror of `schema/storage.ts`'s `replace_holds`:
 * the keys a replacing write in flight holds until it answers.
 */
export const replaceHolds = systemTable(
  'replace_holds',
  {
    token: text('token').primaryKey(),
    key: text('key').notNull(),
    store: text('store').notNull(),
    bucket: text('bucket'),
    sent: integer('sent', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    organizationId: text('organization_id'),
  },
  (table) => [index('replace_holds_key_idx').on(table.key)]
)

// Type inference
