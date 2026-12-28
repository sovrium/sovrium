/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, desc, eq, gt, gte, lt, not, or, sql, type Column, type SQL } from 'drizzle-orm'
import {
  AdminBucketFilesDatabaseError,
  AdminBucketFilesRepository,
  type AdminBucketFileRow,
  type AdminBucketFilesListFilters,
  type AdminBucketFilesScope,
  type AdminBucketUploadRow,
} from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import {
  CHAT_ATTACHMENT_KEY_PREFIX,
  COMMENT_ATTACHMENT_KEY_PREFIX,
  STORAGE_KEY_UUID_PREFIX_LENGTH,
} from '@/domain/kernel/identity/storage-key'
import { toFiniteCount } from '@/domain/kernel/sql/count-coercion'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { listRecordAttachmentLinks } from '@/infrastructure/database/record-attachment-links'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import {
  searchAnyColumn,
  startsWithLiteral,
} from '@/infrastructure/database/sql/dialect-sql-helpers'
import { bucketFileRuleCondition } from '@/infrastructure/database/table-queries/bucket-file-rule-condition'
import { ownedWithinReach } from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  withinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { notClaimed } from '@/infrastructure/storage/catalog-claim'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Wrap a DB promise, adapting failures to AdminBucketFilesDatabaseError. */
const wrap = makeDbWrap((cause) => new AdminBucketFilesDatabaseError({ cause }))

/**
 * The rows one bucket listing covers: those recorded under the bucket, plus —
 * for the built-in `system` bucket — the linked keys, whichever bucket holds
 * them. The key list is bound as ONE JSON parameter (S3), never spliced — and
 * never one placeholder per key, because the linked-key count grows with the
 * data and would cross the engine's placeholder cap (SQLite 32,766, PostgreSQL
 * 65,535), failing the whole listing. See `isInValueSetOn`.
 */
const scopeCondition = (dialect: Dialect, scope: AdminBucketFilesScope): SQL => {
  const files = fileStorageMetadataTable()
  const own = eq(files.bucket, scope.bucket)
  const alsoKeys = scope.alsoKeys ?? []
  const scoped =
    alsoKeys.length === 0 ? own : (or(own, dialect.sql.isInValueSet(files.key, alsoKeys)) ?? own)
  // A replacing write's claim, whose bytes are not stored yet, is not a file.
  return and(scoped, notClaimed()) ?? scoped
}

/**
 * Build the optional mimeType filter condition list. A `typePrefix` (`image/`)
 * matches by literal leading text; a `typeExact` (`image/png`) resolves to a
 * strict `=` match — the use case routes anything not ending in `/` through
 * `typeExact`. Spread immutably so the result is a frozen ReadonlyArray<SQL>.
 *
 * Both arms are case-SENSITIVE, and that agreement is the point. This function
 * previously hand-rolled its prefix arm as drizzle's bare `like()`, which is
 * case-sensitive on PostgreSQL and ASCII-case-INSENSITIVE on SQLite: one
 * request, one dataset, two answers (`?type=IMAGE/` returned nothing on
 * PostgreSQL and every PNG on SQLite), while `?type=IMAGE/PNG` returned nothing
 * on either because the exact arm's `eq()` never folded case. One knob cannot
 * hold two rules, so the prefix arm is aligned to its own sibling —
 * {@link startsWithLiteral}, which is case-sensitive AND metacharacter-literal
 * by construction on both engines. See that helper for why no `LIKE` spelling,
 * escaped or not, can deliver this on SQLite.
 */
const buildTypeConditions = (filters: AdminBucketFilesListFilters): ReadonlyArray<SQL> => {
  const files = fileStorageMetadataTable()
  if (filters.typeExact !== undefined) {
    return [eq(files.mimeType, filters.typeExact)]
  }
  if (filters.typePrefix !== undefined) {
    return [startsWithLiteral(files.mimeType, filters.typePrefix)]
  }
  return []
}

/**
 * Build the optional `?q=` free-text predicate: the term occurs in `filename`
 * OR in the storage `key`.
 *
 * {@link searchAnyColumn} rather than {@link startsWithLiteral} above it: this
 * term carries an operator's prose, so it folds case and matches anywhere, with
 * `%` and `_` escaped.
 *
 * `mimeType` is deliberately NOT searched — the `type` knob owns that, and a
 * term leaking into it would make `?type=image/&q=png` answer a question the
 * toolbar never showed the operator asking.
 *
 * Empty when no term was supplied, so the page stays unfiltered: clearing the
 * box must restore the browser, not blank it.
 */
const buildSearchConditions = (filters: AdminBucketFilesListFilters): ReadonlyArray<SQL> => {
  const files = fileStorageMetadataTable()
  return searchAnyColumn(filters.q, files.filename, files.key)
}

/**
 * The name the browser SHOWS for a stored file, as a SQL expression.
 *
 * Sovrium stores an upload under a `<uuid>-<filename>` key and records that
 * whole basename as `file_storage_metadata.filename`; the list projection strips
 * the prefix before rendering (`stripStorageKeyUuidPrefix`). So the column and
 * the cell disagree, and `ORDER BY filename` would order the browser by four
 * random UUIDs while presenting four names — an ordering that looks arbitrary
 * because it IS arbitrary. Sorting has to run over what the reader can see.
 *
 * The prefix is fixed-width, so the strip is a slice guarded by a shape test:
 * `_` matches exactly one character in a LIKE pattern on both engines, which
 * makes `________-____-____-____-____________-%` a portable "does this begin
 * with something UUID-shaped". The width comes from
 * {@link STORAGE_KEY_UUID_PREFIX_LENGTH} rather than being counted out here, so
 * this expression and the JS strip cannot drift apart on the number.
 *
 * Honest limit: LIKE has no character classes, so this tests the SHAPE
 * (8-4-4-4-12 with dashes) where the JS regex additionally tests that those
 * characters are hex. A filename contrived to match the shape with a non-hex
 * character would sort by its tail while displaying in full. It fails SOFT — one
 * row orders oddly, nothing is lost or hidden — and no key Sovrium generates can
 * reach it, since those prefixes are real UUIDs.
 */
const displayFilename = (): SQL => {
  const files = fileStorageMetadataTable()
  const shape = `${'_'.repeat(8)}-${'_'.repeat(4)}-${'_'.repeat(4)}-${'_'.repeat(4)}-${'_'.repeat(12)}-%`
  // sql-literal: number -- derived from a module constant
  const tail = sql.raw(String(STORAGE_KEY_UUID_PREFIX_LENGTH + 1))
  return sql`CASE WHEN ${files.filename} LIKE ${shape} THEN substr(${files.filename}, ${tail}) ELSE ${files.filename} END`
}

/**
 * The ordering expression for one sort key — the SINGLE place a key becomes a
 * column, read by BOTH the `ORDER BY` and the cursor seek.
 *
 * One place, rather than two kept in agreement by hand. A third place remains,
 * in the use case that encodes the cursor VALUE, and it is the dangerous one: a
 * seek disagreeing with an ordering still answers 200 and still
 * looks perfectly sorted on any single page, and only reveals itself as skipped
 * or repeated rows once someone walks the pages. Adding a sort key means adding
 * it here, to `bucketFilesSortSchema`, and to `cursorValueForItem` — the three
 * are one contract.
 *
 * ## Why the string keys fold case
 *
 * `ORDER BY <text column>` is not one ordering. SQLite applies BINARY collation
 * — raw byte order, which puts every capitalised name in a block ahead of every
 * lower-case one — while Postgres applies the database collation, normally
 * dictionary order. The same bucket would therefore present two different
 * browsers depending on which engine is underneath, and the naive fix passes on
 * Postgres (what CI defaults to) while shipping the wrong order on SQLite (what
 * every self-hoster runs). `lower()` is the one spelling both engines agree on,
 * it is what an operator reading an alphabetical file list expects — `README.md`
 * next to `readme-old.md`, not in a separate uppercase block — and it is already
 * how the `?q=` path folds (see `searchAnyColumn`).
 *
 * Two names equal under `lower()` are separated by the `id` tie-break, so the
 * `(<sortKey>, id)` tuple stays strictly monotonic and the cursor never revisits
 * a row.
 */
const sortColumnExpression = (sort: AdminBucketFilesListFilters['sort']): SQL | Column => {
  const files = fileStorageMetadataTable()
  if (sort === 'size') return files.size
  if (sort === 'createdAt') return files.createdAt
  if (sort === 'mimeType') return sql`lower(${files.mimeType})`
  return sql`lower(${displayFilename()})`
}

/**
 * Coerce a cursor's `value` half into the bound term the seek compares against
 * {@link sortColumnExpression} for the same key.
 *
 * The two must be symmetric or the seek lands in a different place from the
 * ordering. `createdAt` binds a `Date` so drizzle renders the column's native
 * type on both dialects (timestamptz vs epoch-ms); `size` binds a `Number`; the
 * string keys are folded by SQL `lower()` rather than by JS `toLowerCase()`, so
 * both sides of the comparison fold under the SAME rule — JS folds the full
 * Unicode range while SQLite's `lower()` is ASCII-only, and mixing the two would
 * make the seek disagree with the ordering exactly where a non-ASCII name sits.
 */
const cursorBoundValue = (
  sort: AdminBucketFilesListFilters['sort'],
  value: string
): SQL | Readonly<Date> | number => {
  if (sort === 'size') return Number(value)
  if (sort === 'createdAt') return new Date(value)
  return sql`lower(${value})`
}

/**
 * Present a sort expression to drizzle's comparison builders.
 *
 * `gt` / `lt` / `eq` are overloaded on `Column` OR `SQL`, never on their union,
 * so a value typed as the union matches no overload even though every one of
 * them accepts it at runtime — the builders emit `sql\`${left} > ${…}\`` and
 * both variants are SQLWrappers the template renders identically. Passing the
 * `Column` through unwrapped rather than folding it into an `SQL` is load
 * bearing, not cosmetic: it is what lets drizzle bind the right-hand value with
 * the COLUMN's driver mapper, which is how a `Date` reaches SQLite as epoch-ms
 * instead of as an object the driver rejects.
 */
const comparable = (expression: SQL | Column): SQL => expression as SQL

/**
 * Build the deterministic cursor-seek predicate for the `(<sortKey>, id)` tuple.
 * For `desc`: rows strictly "after" the cursor are `sortExpr < value OR (sortExpr
 * = value AND id < id)`. For `asc`: the mirror with `>`. Returns an empty list
 * when no cursor is set (first page).
 *
 * The comparison runs over {@link sortColumnExpression} — the SAME expression
 * the `ORDER BY` uses, not merely the same column. That distinction is the whole
 * point for the folded string keys: seeking on the raw column while ordering on
 * `lower()` would skip or repeat rows at every page boundary whose neighbours
 * differ only in case.
 */
const buildCursorConditions = (filters: AdminBucketFilesListFilters): ReadonlyArray<SQL> => {
  if (filters.cursor === undefined) return []
  const files = fileStorageMetadataTable()
  const { value, id } = filters.cursor

  const sortExpr = comparable(sortColumnExpression(filters.sort))
  const sortValue = cursorBoundValue(filters.sort, value)

  const beyond = filters.order === 'asc' ? gt(sortExpr, sortValue) : lt(sortExpr, sortValue)
  const tieBreak = filters.order === 'asc' ? gt(files.id, id) : lt(files.id, id)
  const seek = or(beyond, and(eq(sortExpr, sortValue), tieBreak))
  return seek !== undefined ? [seek] : []
}

/**
 * Drizzle implementation for {@link AdminBucketFilesRepository.listFiles}.
 * Pulled out of the `wrap()` callback so the latter stays under the complexity
 * cap. Fetches `limit + 1` rows ordered by the `(<sortKey>, id)` tuple so the
 * use case can derive `hasMore`.
 */
const listFilesImpl = async (
  db: PortableDb,
  dialect: TenantDialect,
  filters: AdminBucketFilesListFilters
): Promise<ReadonlyArray<AdminBucketFileRow>> => {
  const files = fileStorageMetadataTable()
  const foldedKey = sql`lower(${files.key})`
  // All three knobs AND together. The search sits INSIDE the same WHERE as the
  // cursor seek, which is what makes the `limit + 1` overfetch an overfetch of
  // MATCHES — so `nextCursor` walks the match stream and terminates on it,
  // rather than offering pages a six-result search does not have.
  const conditions = [
    scopeCondition(dialect, filters.scope),
    ownedWithinReach(dialect, files.organizationId),
    // A chat attachment is its uploader's alone, a comment's file its thread's:
    // the file browser lists neither.
    not(startsWithLiteral(files.key, CHAT_ATTACHMENT_KEY_PREFIX)),
    not(startsWithLiteral(files.key, COMMENT_ATTACHMENT_KEY_PREFIX)),
    ...(filters.exceptFolders ?? []).map((folder) => not(startsWithLiteral(foldedKey, folder))),
    ...buildTypeConditions(filters),
    ...buildSearchConditions(filters),
    ...(filters.keyPrefix === undefined ? [] : [startsWithLiteral(files.key, filters.keyPrefix)]),
    ...(filters.fileRule === undefined
      ? []
      : [bucketFileRuleCondition(dialect, filters.scope.bucket, filters.fileRule)]),
    ...buildCursorConditions(filters),
  ]

  const sortCol = sortColumnExpression(filters.sort)
  const direction = filters.order === 'asc' ? asc : desc
  // `id` is the deterministic tie-breaker — same direction as the primary key so
  // the `(<sortKey>, id)` tuple is strictly monotonic and the cursor never
  // revisits a row.
  const orderBy: ReadonlyArray<SQL> = [direction(sortCol), direction(files.id)]

  const query = db
    .select({
      id: files.id,
      key: files.key,
      bucket: files.bucket,
      filename: files.filename,
      mimeType: files.mimeType,
      size: files.size,
      createdAt: files.createdAt,
    })
    .from(files)
    .orderBy(...orderBy)
    .limit(filters.limit + 1)

  const rows = await query.where(and(...conditions))
  return rows as ReadonlyArray<AdminBucketFileRow>
}

/** What every sum counts: the files whose bytes are stored, of the caller's organisation. */
const storedWithinReach = (dialect: TenantDialect): SQL | undefined =>
  and(notClaimed(), ownedWithinReach(dialect, fileStorageMetadataTable().organizationId))

/** How many files, and their bytes. */
const fileSums = () => ({
  files: sql<unknown>`count(*)`,
  bytes: sql<unknown>`coalesce(sum(${fileStorageMetadataTable().size}), 0)`,
})

/** {@link fileSums} over the files of `where` the caller reaches, all of them without one. */
const sumFiles = async (db: PortableDb, dialect: TenantDialect, where?: SQL) => {
  const rows = await db
    .select(fileSums())
    .from(fileStorageMetadataTable())
    .where(and(where, storedWithinReach(dialect)))
  return { files: toFiniteCount(rows[0]?.files), bytes: toFiniteCount(rows[0]?.bytes) }
}

const members: MembersOverDatabase<typeof AdminBucketFilesRepository> = {
  listFiles: (db, dialect) => (filters) =>
    withinBoundary(dialect, (limited) => wrap(async () => listFilesImpl(db, limited, filters))),

  sumTotalBytes: (db, dialect) => (scope) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => (await sumFiles(db, limited, scopeCondition(limited, scope))).bytes)
    ),

  usageByBucket: (db, dialect) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => {
        const files = fileStorageMetadataTable()
        const rows = await db
          .select({ bucket: files.bucket, ...fileSums() })
          .from(files)
          .where(storedWithinReach(limited))
          .groupBy(files.bucket)
        return rows.map((row) => ({
          bucket: row.bucket,
          fileCount: toFiniteCount(row.files),
          totalBytes: toFiniteCount(row.bytes),
        }))
      })
    ),

  listRecordAttachmentLinks: (db, dialect) => (app) =>
    withinBoundary(dialect, (limited) =>
      listRecordAttachmentLinks({ client: db, dialect: limited }, app)
    ),

  listUploadsSince: (db, dialect) => (since) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => {
        // Upload-series source. `createdAt` is bound as a `Date`, which drizzle
        // renders as a timestamptz comparison on Postgres and as epoch-ms on
        // SQLite (`timestamp_ms` mode) — the same binding the file-browser's
        // date cursor already relies on.
        const files = fileStorageMetadataTable()
        return (await db
          .select({ size: files.size, createdAt: files.createdAt })
          .from(files)
          .where(
            and(gte(files.createdAt, since), storedWithinReach(limited))
          )) as ReadonlyArray<AdminBucketUploadRow>
      })
    ),

  summariseCatalog: (db, dialect) =>
    withinBoundary(dialect, (limited) => wrap(() => sumFiles(db, limited))),

  summariseUploadsBetween:
    (db, dialect) =>
    ({ from, to }) =>
      withinBoundary(dialect, (limited) =>
        wrap(() => {
          const { createdAt } = fileStorageMetadataTable()
          return sumFiles(db, limited, and(gte(createdAt, from), lt(createdAt, to)))
        })
      ),
}

/**
 * Admin Bucket Files Repository Implementation (Drizzle).
 *
 * Three dialect-aware reads over `system.file_storage_metadata` backing the
 * admin bucket file browser and the storage overview's upload series. All
 * projection / cursor / pagination / bucketing logic lives in the application
 * layer; this layer emits only raw queries. Dialect resolution is handled by
 * the per-call `fileStorageMetadataTable()` selector (PG
 * `system.file_storage_metadata` vs SQLite flat `system_file_storage_metadata`).
 *
 * Every listing is scoped to one bucket (the `bucket` column each upload
 * records); the built-in `system` bucket's scope also takes the keys linked to
 * a record, whichever bucket holds them. Every read, listing or total, leaves
 * out a replacing write's claim ({@link notClaimed}): a row whose bytes are not
 * stored yet is not a file, and is counted nowhere until it settles.
 */
export const AdminBucketFilesRepositoryLive = layerOverDatabase(AdminBucketFilesRepository, members)
