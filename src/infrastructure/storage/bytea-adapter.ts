/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, isNull, sql } from 'drizzle-orm'
import {
  UNATTRIBUTED_BUCKET,
  storageObjectNotFound,
} from '@/application/ports/services/storage-service'
import { hasBuiltDbClient } from '@/infrastructure/database/drizzle/db-bun'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { pingThroughMaintenanceSlot } from '@/infrastructure/database/sql/postgres-connection-budget'
import { devTimelineCreatedAt } from '@/infrastructure/process/server-boot-instant'
import { notClaimed } from './catalog-claim'
import type { BucketBinding } from '@/application/ports/services/storage-service'
import type { PgDb, PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The value the `bucket` column takes for a binding.
 *
 * An unattributed write records NULL — the caller declined to name a bucket,
 * and inventing one would expose the object through that bucket's route.
 */
/*
 * `null`, not `undefined`: Drizzle treats the two differently. `null` writes SQL
 * NULL and CLEARS a previous binding on conflict; `undefined` omits the column
 * and would silently RETAIN it, letting an unattributed write inherit a bucket
 * it never asserted.
 */
export const bucketColumnValue = (bucket: BucketBinding): string | null =>
  bucket === UNATTRIBUTED_BUCKET ? null : bucket

/**
 * Does the bucket a caller named match the binding recorded for the object?
 *
 * FAIL CLOSED. A recorded NULL matches NOTHING: an object written before this
 * binding existed, or by a caller that named no bucket, has no known owner, and
 * an object with no known owner must not be reachable through a bucket that is
 * merely guessing. Objects a boot-time repair can attribute are repaired; the
 * rest stay dark until re-uploaded, which is the accepted cost of not serving
 * an admin-only file through a public route.
 *
 * `UNATTRIBUTED_BUCKET` opts out of the comparison entirely — it is the marker
 * for callers that have no bucket concept, and no HTTP route can reach it.
 */
export const bucketBindingMatches = (
  bucket: BucketBinding,
  recorded: string | null | undefined
): boolean => bucket === UNATTRIBUTED_BUCKET || recorded === bucket

/**
 * May a write to this key record `bucket`, given the binding already on the row?
 *
 * A write to a key nobody owns CREATES the binding; a write to a key this same
 * bucket already owns REPLACES the bytes, which is an ordinary re-upload. Any
 * other pairing is a REBIND, and a rebind is what turns a permissive bucket's
 * write right into a write right over every other bucket's objects: a catalog
 * upsert ending `bucket = EXCLUDED.bucket` would let the read-side ownership
 * check on the download path compare against the value the attacker had just
 * written, and agree.
 *
 * Read the asymmetry with {@link bucketBindingMatches} deliberately, because the
 * two treat `UNATTRIBUTED_BUCKET` in opposite ways and both are correct:
 *
 * - On READ it is a WAIVER — "I have no bucket concept, give me the object" —
 *   so it skips the comparison and does not even require a catalog row. The
 *   automation `file:*` actions address keys written out of band.
 * - On WRITE it is a VALUE, the NULL that {@link bucketColumnValue} produces,
 *   and so it must be compared like any other. An unattributed write that
 *   silently cleared a real binding would be a rebind too — to nothing — and
 *   under fail-closed reads that does not open the object up, it makes it dark.
 *
 * A recorded NULL is therefore claimable only by another unattributed write.
 * Legacy rows from before this binding existed stay unwritable through a named
 * bucket until the boot-time repair attributes them, which is the same
 * fail-closed trade the read path already makes.
 */
export const bucketBindingPermitsWrite = (
  bucket: BucketBinding,
  recorded: string | null | undefined
): boolean => recorded === undefined || recorded === bucketColumnValue(bucket)

/**
 * PostgreSQL bytea storage adapter.
 *
 * Persists binary content to the platform-internal `system.file_storage_bytea`
 * table, with metadata in `system.file_storage_metadata`. Both tables are
 * created by Drizzle schema migrations (see
 * `src/infrastructure/database/drizzle/schema/storage.ts`) and follow the
 * `system.*` naming convention documented in
 * `[internal ref]`.
 *
 * This is the zero-dependency fallback when no S3 or local storage is configured.
 */

/**
 * Check connectivity when the bytea provider is selected (STORAGE_PROVIDER
 * unset, DATABASE_URL set); migrations create the tables later. A start's
 * check, its first read, uses the maintenance slot so the request pool is
 * built once, after the runtime-settings probe. Later checks (an account
 * erasure builds this layer per call) reuse the pool: a second connection
 * beside it could exceed `DATABASE_POOL_MAX`. Rejects when unreachable.
 */
export const byteaValidateAndInit = async (client: PgDb, databaseUrl: string): Promise<void> => {
  await (hasBuiltDbClient()
    ? client.execute(sql`SELECT 1`)
    : pingThroughMaintenanceSlot(databaseUrl))
}

/**
 * The payload stored under `key`, read at most `maxBytes`: the database
 * measures the payload and sends it only when it is within the cap, so a
 * larger payload never leaves the database. `undefined` past the cap. The only
 * read of a payload's bytes: there is no unbounded one.
 */
export const byteaDownloadWithin = async (
  client: PgDb,
  key: string,
  bucket: BucketBinding,
  maxBytes: number
): Promise<Uint8Array | undefined> => {
  // An unattributed caller compares nothing; a bucket-scoped one must match the
  // recorded binding, and a NULL binding matches no bucket (fail closed).
  const bucketPredicate = bucket === UNATTRIBUTED_BUCKET ? sql`` : sql`AND m.bucket = ${bucket}`
  const result = (await client.execute(sql`
    SELECT octet_length(b.content) AS size,
      CASE WHEN octet_length(b.content) <= ${maxBytes}::bigint THEN b.content END AS content
    FROM system.file_storage_bytea b
    JOIN system.file_storage_metadata m ON m.id = b.metadata_id
    WHERE m.key = ${key} AND m.storage_provider = 'bytea' ${bucketPredicate}
    LIMIT 1
  `)) as readonly Record<string, unknown>[]
  const row = result[0]
  if (!row) throw storageObjectNotFound(key)
  return payloadWithinOf(row)
}

/**
 * The payload a bounded read answered: its bytes, or `undefined` when the
 * database held them back as past the cap (a measured size, no content).
 */
export const payloadWithinOf = (row: Readonly<Record<string, unknown>>): Uint8Array | undefined => {
  const { content } = row
  if (content === null || content === undefined) return undefined
  return content instanceof Uint8Array ? content : new Uint8Array(content as ArrayBuffer)
}

/**
 * The stored payload's length in bytes, read without fetching it; `undefined`
 * when no bytea payload is stored under `key`. The payload cascades off its
 * catalog row, so on this provider the store and the catalog are one.
 */
export const byteaStoredSize = async (client: PgDb, key: string): Promise<number | undefined> => {
  const result = (await client.execute(sql`
    SELECT octet_length(b.content) AS size
    FROM system.file_storage_bytea b
    JOIN system.file_storage_metadata m ON m.id = b.metadata_id
    WHERE m.key = ${key} AND m.storage_provider = 'bytea'
    LIMIT 1
  `)) as readonly Record<string, unknown>[]
  return payloadSizeOf(result)
}

/** The `size` a {@link byteaStoredSize} query returned; `undefined` when no payload row came back. */
export const payloadSizeOf = (rows: readonly Record<string, unknown>[]): number | undefined => {
  const size = rows[0]?.['size']
  return size === undefined || size === null ? undefined : Number(size)
}

/**
 * Delete by key. The bytea row is removed automatically via the
 * `metadata_id` FK ON DELETE CASCADE.
 * Throws "File not found: <key>" when no row matches, so the route handler
 * can return 404 via `isNotFoundError`.
 */
export const byteaDelete = async (
  client: PgDb,
  key: string,
  bucket: BucketBinding
): Promise<void> => {
  const bucketPredicate = bucket === UNATTRIBUTED_BUCKET ? sql`` : sql`AND bucket = ${bucket}`
  const result = (await client.execute(sql`
    DELETE FROM system.file_storage_metadata
    WHERE key = ${key} AND storage_provider = 'bytea' ${bucketPredicate}
    RETURNING key
  `)) as readonly Record<string, unknown>[]
  if (result.length === 0) {
    throw storageObjectNotFound(key)
  }
}

/** What a catalog write records for one object. */
export interface CatalogWrite {
  readonly key: string
  readonly mimeType: string
  readonly size: number
  readonly storageProvider: string
  readonly bucket: BucketBinding
  /** The person behind the write, recorded only when the key is new. */
  readonly uploadedById?: string
  /** The automation behind the write, recorded only when the key is new. */
  readonly generatedBy?: string
  /** The customer organisation of the write, recorded only when the key is new. */
  readonly organizationId?: string | undefined
  /** The name the catalog records, when the key does not end with it. */
  readonly filename?: string
  /**
   * The store the bytes are written to (`store-identity.ts`), never a
   * credential: what a delete after a change of store is owed on.
   */
  readonly store?: string
}

/** The catalog row `file` inserts: its basename, its MIME type without parameters. */
export const catalogRowValues = (file: CatalogWrite) => ({
  key: file.key,
  filename: file.filename ?? file.key.split('/').at(-1) ?? file.key,
  // "text/plain;charset=utf-8" → "text/plain": the stored value is the base type.
  mimeType: (file.mimeType.split(';').at(0) ?? file.mimeType).trim(),
  size: file.size,
  storageProvider: file.storageProvider,
  bucket: bucketColumnValue(file.bucket),
  uploadedById: file.uploadedById ?? null,
  generatedBy: file.generatedBy ?? null,
  store: file.store ?? null,
  ...(file.organizationId === undefined ? {} : { organizationId: file.organizationId }),
  // On a host pinned with `SOVRIUM_DEV_CLOCK`, dated on its development timeline.
  ...devTimelineCreatedAt(),
})

/**
 * The `created_at` a hand-written catalog insert supplies: on a host pinned
 * with `SOVRIUM_DEV_CLOCK`, the instant on its development timeline; otherwise
 * nothing, so the column's own default stamps the row as it always has.
 */
export const pinnedCreatedAtSql = () => {
  const { createdAt } = devTimelineCreatedAt()
  return createdAt === undefined
    ? { column: sql.raw(''), value: sql.raw('') }
    : { column: sql.raw(', created_at'), value: sql`, ${createdAt.toISOString()}::timestamptz` }
}

/**
 * Update the SETTLED row `id` at `file.key` whose bucket is unchanged, answering
 * how many rows it updated: never an insert, never a claim (a writer's, or a
 * guarded delete's hold), and never another row at the key. The row step of a
 * replacing write, pinned to the id its check read: 0 means the row went while
 * the bytes were on their way, and a row at the key with another id is
 * somebody else's file.
 */
export const updateSettledFileMetadata = async (
  client: PortableDb,
  file: CatalogWrite,
  id: string
): Promise<number> => {
  const { filename, mimeType, size, storageProvider, bucket, store } = catalogRowValues(file)
  const files = fileStorageMetadataTable()
  const ownerUnchanged = bucket === null ? isNull(files.bucket) : eq(files.bucket, bucket)
  const updated = await client
    .update(files)
    // The new bytes are on the store this write sent them to.
    .set({ filename, mimeType, size, storageProvider, ...(store === null ? {} : { store }) })
    .where(and(eq(files.id, id), eq(files.key, file.key), ownerUnchanged, notClaimed()))
    .returning({ key: files.key })
  return updated.length
}

/** The catalog row of a stored file, as {@link readFileMetadata} reads it. */
interface FileMetadata {
  readonly id: string
  readonly contentType: string
  readonly size: number
  readonly lastModified: string
  readonly bucket: string | null
  readonly uploadedBy: string | null
  readonly generatedBy: string | null
  /** The store the bytes were written to; never part of an answer. */
  readonly store: string | null
  /** The customer organisation the file is of; never part of an answer. */
  readonly organizationId: string | null
}

/**
 * Read the catalog row for `key` from the file_storage_metadata catalog. Every
 * provider (S3, local, bytea) keeps this table in sync (through a claim,
 * {@link updateSettledFileMetadata}, or `byteaUploadIn` in `./bytea-upload`),
 * so this is the provider-agnostic source for a file's content type / size /
 * last-modified timestamp, and its row `id`, which a replacing write pins its
 * row step to. Returns `undefined` when no file is stored under `key`.
 *
 * Uses the dialect-aware Drizzle query builder so the read is portable across
 * PostgreSQL and SQLite (the local provider — the zero-config SQLite default —
 * resolves `StorageService.getMetadata` through this path, and bun:sqlite has no
 * `db.execute()`), as every catalog write here does.
 */
export const readFileMetadata = async (
  client: PortableDb,
  key: string
): Promise<FileMetadata | undefined> => {
  const files = fileStorageMetadataTable()
  const rows = await client
    .select({
      id: files.id,
      mimeType: files.mimeType,
      size: files.size,
      modified: files.createdAt,
      bucket: files.bucket,
      uploadedBy: files.uploadedById,
      generatedBy: files.generatedBy,
      store: files.store,
      organizationId: files.organizationId,
    })
    .from(files)
    // A claim — a replacing write's row whose bytes are not stored yet — reads as absent.
    .where(and(eq(files.key, key), notClaimed()))
    .limit(1)
  const row = rows[0]
  if (!row) return undefined
  // `createdAt` is a `Date` via the SQLite `timestamp_ms` / PG `timestamptz`
  // column mapping; coerce defensively in case a raw string slips through.
  const modified =
    row.modified instanceof Date
      ? row.modified.toISOString()
      : new Date(row.modified as string).toISOString()
  return {
    id: row.id,
    contentType: row.mimeType,
    size: Number(row.size),
    lastModified: modified,
    bucket: row.bucket,
    uploadedBy: row.uploadedBy,
    generatedBy: row.generatedBy,
    store: row.store,
    organizationId: row.organizationId,
  }
}
