/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import {
  boolean,
  text,
  timestamp,
  integer,
  index,
  customType,
  primaryKey,
} from 'drizzle-orm/pg-core'
import { users } from '../../../auth/better-auth/schema'
import { systemSchema } from './migration-audit'

/**
 * Custom bytea column type for PostgreSQL binary storage.
 */
const bytea = customType<{ data: Buffer }>({
  dataType() {
    return 'bytea'
  },
})

/**
 * File Storage Metadata Table
 *
 * Metadata for files across all storage backends (S3, local, bytea).
 */
export const fileStorageMetadata = systemSchema.table(
  'file_storage_metadata',
  {
    id: text('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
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
 * File Storage Bytea Table
 *
 * PostgreSQL bytea content storage (fallback when S3/local not configured).
 * References file_storage_metadata for metadata.
 */
export const fileStorageBytea = systemSchema.table('file_storage_bytea', {
  id: text('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  metadataId: text('metadata_id')
    .notNull()
    .references(() => fileStorageMetadata.id, { onDelete: 'cascade' })
    .unique(),
  content: bytea('content').notNull(),
  /**
   * Bumped by the very statement that replaces `content`: the object's identity
   * for a paused run's fingerprint, which changes with every write of the bytes.
   */
  writeCount: integer('write_count').notNull().default(1),
})

/**
 * Owed Object Deletes
 *
 * The keys whose catalog row a delete removed while their bytes, kept outside
 * the database (local disk, an object store), are not confirmed gone. A key is
 * written here in the SAME transaction that removes its row, cleared once the
 * store confirms the delete (or finds nothing there), and retried by the
 * erasure sweeps and at boot until then. Engine-internal: never exported,
 * never shown, and deleted with the bytes it stands for.
 */
export const owedObjectDeletes = systemSchema.table(
  'owed_object_deletes',
  {
    // The store that held the bytes: its provider and location (an object
    // store's endpoint host and bucket, or a local directory), never a credential.
    store: text('store').notNull(),
    key: text('key').notNull(),
    // Rewritten by every owe of the entry; a clear removes it only while it
    // still holds the token the clearing attempt read or wrote.
    token: text('token').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The earliest time a retry may run the delete; NULL means now. Set for an
    // upload whose answer timed out, whose request may still land: owing the
    // key again keeps the later of the two times.
    notBefore: timestamp('not_before', { withTimezone: true }),
    // The customer organisation whose file it was, which is not said erased
    // while a delete is owed for one of its own; NULL for a file of nobody.
    organizationId: text('organization_id'),
  },
  (table) => [primaryKey({ columns: [table.store, table.key] })]
)

/**
 * Replace Holds
 *
 * One row per replacing write in flight onto a stored file: it holds the key
 * from before the bytes are sent until the write answers, so no create of the
 * key lands under it. It names only the key, the writer's token, the store the
 * bytes go to, the bucket of the write, the customer organisation of the file
 * and whether its bytes were sent. A hold older than the claim bound is stale. Engine-internal: never read by a
 * download, a listing, an export or a console page. A restore copies only
 * the holds whose bytes were sent: each is the record of bytes at its key.
 */
export const replaceHolds = systemSchema.table(
  'replace_holds',
  {
    token: text('token').primaryKey(),
    key: text('key').notNull(),
    store: text('store').notNull(),
    bucket: text('bucket'),
    sent: boolean('sent').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // The customer organisation whose file is replaced, for the delete the
    // release may owe: the server releasing it may not be the one that took it.
    organizationId: text('organization_id'),
  },
  (table) => [index('replace_holds_key_idx').on(table.key)]
)

// Type inference
export type FileStorageMetadataRow = typeof fileStorageMetadata.$inferSelect
export type NewFileStorageMetadata = typeof fileStorageMetadata.$inferInsert
export type FileStorageByteaRow = typeof fileStorageBytea.$inferSelect
