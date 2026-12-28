/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Use case for the bucket file-browser endpoint
 * (`GET /api/admin/buckets/:bucketName/files`).
 *
 * The application layer owns ALL pure logic:
 *   - resolving the `type` query knob into a mimeType prefix-vs-exact filter
 *     (trailing-slash → prefix, full type → exact),
 *   - the opaque cursor encode/decode pair (base64 of `{ value, id }`, where
 *     `value` is the sort-key value of the last row — `createdAt` ISO for
 *     `date`, the byte size as a string for `size`),
 *   - file-item building (dialect-native `createdAt` → ISO coercion),
 *   - deriving `hasMore` / `nextCursor` from the `limit + 1` fetch,
 *   - assembling + response-schema-validating the body (incl. `totalBytes`).
 *
 * Only the raw `file_storage_metadata` reads (cursor list + total-bytes sum)
 * live in the infrastructure repository, accessed via
 * {@link AdminBucketFilesRepository}. The audit emit (`bucket.files.queried`)
 * stays in the route after a successful read.
 */

import { Effect } from 'effect'
import {
  AdminBucketFilesRepository,
  type AdminBucketFileRow,
  type AdminBucketFilesDatabaseError,
  type AdminBucketFilesListFilters,
  type AdminBucketFilesScope,
  type AdminRecordAttachmentLink,
} from '@/application/ports/repositories/buckets/admin-bucket-files-repository'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { parseJsonRecord } from '@/domain/kernel/format/json-text'
import { stripStorageKeyUuidPrefix } from '@/domain/kernel/identity/storage-key'
import {
  BUCKET_FILES_SORT_FIELDS,
  bucketFilesResponseSchema,
  type BucketFileItem,
  type BucketFilesOrder,
  type BucketFilesSort,
} from '@/domain/models/api/admin/buckets/files'
import { readableName } from '@/domain/models/app/auth/readable-name-service'
import { isSystemBucketName } from '@/domain/models/app/buckets/bucket-identity'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { ConsoleLanguage } from '@/application/use-cases/admin/operator-language'
import type { App } from '@/domain/models/app'

// ─── Pure file-item helper ──────────────────────────────────────────────────

/** Coerce a dialect-native `createdAt` to an ISO 8601 string. */
function createdAtIso(raw: Readonly<Date> | string): string {
  return raw instanceof Date ? raw.toISOString() : new Date(raw).toISOString()
}

/** Where the system listing reads its provenance names from. */
interface SystemListing {
  readonly links: ReadonlyMap<string, AdminRecordAttachmentLink>
  readonly app: App
  readonly language: ConsoleLanguage
}

/**
 * The table and field of a link as a person reads them, in the operator's
 * language: the table by its declared plural, else its singular, else its name;
 * the field by its declared label, else its name.
 */
function linkLabels(link: AdminRecordAttachmentLink, { app, language }: SystemListing) {
  const translate = (text: string) => resolveTranslationPattern(text, language, app.languages)
  const table = (app.tables ?? []).find((candidate) => candidate.name === link.table)
  const tableLabel = table?.labelPlural ?? table?.label
  const fieldLabel = table?.fields.find((candidate) => candidate.name === link.field)?.label
  return {
    tableLabel: tableLabel === undefined ? link.table : translate(tableLabel),
    fieldLabel: fieldLabel === undefined ? link.field : translate(fieldLabel),
  }
}

/**
 * Where a row came from, on the built-in `system` bucket's listing only: the
 * bucket that holds it, and — for a file linked to a record — the table, record
 * and field that reference it, each beside the name a person reads it by. Other
 * listings carry none of these.
 */
function systemListingProvenance(
  row: AdminBucketFileRow,
  system: SystemListing
): Partial<Omit<BucketFileItem, 'key' | 'filename' | 'size' | 'mimeType' | 'createdAt' | 'file'>> {
  const link = system.links.get(row.key)
  const bucket = row.bucket ?? link?.bucket
  return {
    // The name the bucket list reads the bucket by: a bucket declares no label.
    ...(bucket !== undefined ? { bucket, bucketLabel: readableName(bucket) } : {}),
    ...(link !== undefined
      ? {
          table: link.table,
          recordId: link.recordId,
          recordLabel: link.recordLabel,
          field: link.field,
          ...linkLabels(link, system),
        }
      : {}),
  }
}

/**
 * Build the canonical file-browser item from a metadata row. Pure — the row is
 * supplied by the caller (sourced via the repository).
 */
function buildFileItem(
  row: AdminBucketFileRow,
  system: SystemListing | undefined,
  listed: string
): BucketFileItem {
  const provenance = system !== undefined ? systemListingProvenance(row, system) : {}
  // Through the bucket that holds the file: the file route refuses a key whose
  // recorded bucket is not the one it is addressed through.
  const holder = provenance.bucket ?? listed
  const path = row.key.split('/').map(encodeURIComponent).join('/')
  return {
    ...provenance,
    file: {
      key: row.key,
      mimeType: row.mimeType,
      url: `/api/buckets/${encodeURIComponent(holder)}/files/${path}`,
    },
    key: row.key,
    // The storage adapters set `file_storage_metadata.filename` to the key's
    // basename (the uuid-prefixed value). Strip the `<uuid>-` prefix so the
    // browser shows the original human filename — matching what the upload echo
    // returns from `file.name` (no drift between the upload row and the list row)
    // and what the download path surfaces via `stripUuidPrefix`.
    filename: stripStorageKeyUuidPrefix(row.filename),
    size: Number(row.size),
    mimeType: row.mimeType,
    createdAt: createdAtIso(row.createdAt),
  }
}

// ─── File-browser cursor (opaque base64 of `{ value, id }`) ─────────────────

/**
 * Encode a file-browser cursor — opaque base64 of `{ value, id }`. `value` is
 * the sort-key value of the last row on the page (the `createdAt` ISO for the
 * `date` sort, the byte size as a string for the `size` sort); `id` is the row
 * id tie-breaker.
 */
export function encodeFilesCursor(value: string, id: string): string {
  return Buffer.from(JSON.stringify({ value, id }), 'utf8').toString('base64')
}

/**
 * Decode a file-browser cursor. Returns `null` (the use case maps that to
 * "ignore the cursor", restarting from the head) when the payload is malformed.
 */
export function decodeFilesCursor(
  cursor: string
): { readonly value: string; readonly id: string } | null {
  const decoded = parseJsonRecord(Buffer.from(cursor, 'base64').toString('utf8'))
  const value = decoded?.['value']
  const id = decoded?.['id']
  return typeof value === 'string' && typeof id === 'string' ? { value, id } : null
}

/**
 * Resolve the `type` query knob into a mimeType filter. A trailing-slash value
 * (`image/`) matches by prefix; a full type (`image/png`) matches exactly. An
 * empty / omitted value means "all types".
 */
function resolveTypeFilter(type: string | undefined): {
  readonly typePrefix?: string
  readonly typeExact?: string
} {
  if (type === undefined || type.length === 0) return {}
  if (type.endsWith('/')) return { typePrefix: type }
  return { typeExact: type }
}

/**
 * Compute the `value` half of the next cursor for a given row, matching the
 * active sort key: the `createdAt` ISO, the byte size as a string, or the string
 * key's own value.
 *
 * This is the THIRD site that has to name the sort column, and the quiet one.
 * The repository's two — the `ORDER BY` and the seek — fail loudly when a key is
 * missing, because the query itself cannot be built. This one always produces
 * SOMETHING, so a key it forgets still answers 200 and still looks perfectly
 * sorted on any page taken alone; the disagreement between the encoded value and
 * the ordering only surfaces as rows skipped or repeated ACROSS pages, which no
 * single-page assertion can see. It is deliberately spelled as an exhaustive
 * fan-out rather than a `sort === 'size' ? … : …` default, so that a new key
 * added to `bucketFilesSortSchema` cannot fall silently into the `createdAt`
 * branch.
 *
 * `item.filename` here is the DISPLAY name — the prefix-stripped value from
 * {@link buildFileItem} — which is exactly what the repository's `filename`
 * ordering expression reconstructs in SQL. Encoding the raw stored value would
 * seek to a different place than the ordering put it.
 */
function cursorValueForItem(item: Readonly<BucketFileItem>, sort: BucketFilesSort): string {
  if (sort === 'size') return String(item.size)
  if (sort === 'filename') return item.filename
  if (sort === 'mimeType') return item.mimeType
  return item.createdAt
}

/**
 * Assemble the repository's WHERE/ORDER inputs from the parsed query, the
 * resolved type filter and the decoded cursor.
 *
 * Every optional knob is spread conditionally rather than passed as `undefined`,
 * so an absent knob is genuinely absent from the filter object — which is what
 * lets the repository distinguish "no search" from "search for nothing".
 */
function buildListFilters(
  input: Readonly<BucketFilesInput>,
  scope: AdminBucketFilesScope,
  typeFilter: { readonly typePrefix?: string; readonly typeExact?: string },
  decoded: { readonly value: string; readonly id: string } | null
): AdminBucketFilesListFilters {
  return {
    scope,
    sort: input.sort,
    order: input.order,
    ...(typeFilter.typePrefix !== undefined ? { typePrefix: typeFilter.typePrefix } : {}),
    ...(typeFilter.typeExact !== undefined ? { typeExact: typeFilter.typeExact } : {}),
    ...(input.q !== undefined ? { q: input.q } : {}),
    ...(decoded !== null ? { cursor: decoded } : {}),
    limit: input.limit,
  }
}

/**
 * Index record links by storage key. A file referenced by several records is
 * listed once, attributed to the first reference found.
 */
function linksByKey(
  links: readonly AdminRecordAttachmentLink[]
): ReadonlyMap<string, AdminRecordAttachmentLink> {
  return new Map(links.toReversed().map((link) => [link.key, link] as const))
}

// ─── Use case ────────────────────────────────────────────────────────────────

/**
 * Validated file-list inputs, parsed by the route from the canonical query
 * schema. The cursor stays opaque here — the use case decodes it (so the
 * encode/decode pair stays co-located with the rest of the pure logic).
 */
export interface BucketFilesInput {
  /** The bucket being listed — a declared one, or the built-in `system`. */
  readonly bucket: string
  /** The app whose attachment columns the `system` listing reads links from. */
  readonly app: App
  /** The operator's console language, which the `system` listing's names are read in. */
  readonly language: ConsoleLanguage
  readonly sort: BucketFilesSort
  readonly order: BucketFilesOrder
  readonly type?: string | undefined
  /**
   * The operator's free-text term over `filename` + `key`, already trimmed and
   * length-checked by `searchTermSchema`. `undefined` means "no search" — the
   * unfiltered page, never an empty one.
   */
  readonly q?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

/**
 * Outcome of the file-list build. `Ok` carries the response-schema-validated
 * body; `ValidationFailed` signals the assembled body failed the response gate
 * (the route maps this to a 500 + logs the schema decode error).
 */
export type BucketFilesBuildOutcome =
  | {
      readonly _tag: 'Ok'
      readonly body: {
        readonly items: readonly BucketFileItem[]
        readonly nextCursor: string | null
        readonly totalBytes: number
        readonly appliedQuery: string | null
        readonly sortKeys: readonly string[]
      }
    }
  | { readonly _tag: 'ValidationFailed'; readonly error: unknown }

/**
 * Build the cursor-paginated bucket file-browser body.
 *
 * Pagination semantics: fetch `limit + 1` rows ordered by the `(<sortKey>, id)`
 * tuple in the requested direction; the page is the first `limit` rows;
 * `nextCursor` is non-null only when a `limit + 1`-th row existed. `totalBytes`
 * is the bucket-wide `SUM(size)` — invariant across the `type` filter and across
 * pages (so the file browser's quota bar renders without a second round-trip).
 *
 * `q` composes INTO that seek rather than sitting beside it: the overfetch runs
 * over the MATCHES, so a page is a page of matches and the cursor walks only
 * them. A pager counting the unfiltered table would offer pages a search of six
 * results does not have. `totalBytes` deliberately stays outside the predicate —
 * the quota bar answers "how full is this bucket", which a search does not
 * change, and a quota that fell to zero on a non-matching term would tell the
 * operator their storage had emptied.
 */
export const buildBucketFiles = (
  input: BucketFilesInput
): Effect.Effect<
  BucketFilesBuildOutcome,
  AdminBucketFilesDatabaseError,
  AdminBucketFilesRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* AdminBucketFilesRepository

    const decoded = input.cursor ? decodeFilesCursor(input.cursor) : null
    const typeFilter = resolveTypeFilter(input.type)

    // The built-in `system` bucket also lists every file linked to a record,
    // whichever bucket holds it; any other bucket lists only its own objects.
    const system: SystemListing | undefined = isSystemBucketName(input.bucket)
      ? {
          links: linksByKey(yield* repo.listRecordAttachmentLinks(input.app)),
          app: input.app,
          language: input.language,
        }
      : undefined
    const scope: AdminBucketFilesScope = {
      bucket: input.bucket,
      ...(system !== undefined ? { alsoKeys: [...system.links.keys()] } : {}),
    }

    const [rows, totalBytes] = yield* Effect.all([
      repo.listFiles(buildListFilters(input, scope, typeFilter, decoded)),
      repo.sumTotalBytes(scope),
    ])

    const pageRows = rows.slice(0, input.limit)
    const items = pageRows.map((row) => buildFileItem(row, system, input.bucket))
    const lastRow = pageRows[pageRows.length - 1]
    const lastItem = items[items.length - 1]
    const nextCursor =
      rows.length > input.limit && lastRow !== undefined && lastItem !== undefined
        ? encodeFilesCursor(cursorValueForItem(lastItem, input.sort), lastRow.id)
        : null

    // `sortKeys`: the keys this endpoint orders by, the only columns a grid sorts.
    const sortKeys = BUCKET_FILES_SORT_FIELDS
    const body = { items, nextCursor, totalBytes, appliedQuery: input.q ?? null, sortKeys }
    const parsed = decodeSafe(bucketFilesResponseSchema)(body)
    if (!parsed.success) {
      return { _tag: 'ValidationFailed', error: parsed.error } as const
    }
    return {
      _tag: 'Ok',
      body: {
        ...parsed.data,
        // Echoed on EVERY response (`null` when no term was applied): its
        // presence is what tells the grid the filtering already ran, so it must
        // not narrow the page again over the columns it happens to render.
        appliedQuery: parsed.data.appliedQuery ?? null,
      },
    } as const
  }).pipe(Effect.withSpan('admin.build-bucket-files'))

/**
 * Object count and byte total for each bucket, keyed by bucket name — the
 * per-item usage of the admin bucket list. A bucket with no row is absent (the
 * caller reports zero); unattributed objects (`bucket IS NULL`) belong to none.
 */
export const readBucketUsage: Effect.Effect<
  ReadonlyMap<string, { readonly fileCount: number; readonly totalBytes: number }>,
  AdminBucketFilesDatabaseError,
  AdminBucketFilesRepository | OrganizationBoundary
> = Effect.gen(function* () {
  const repo = yield* AdminBucketFilesRepository
  const rows = yield* repo.usageByBucket
  return new Map(
    rows.flatMap((row) =>
      row.bucket === null
        ? []
        : [[row.bucket, { fileCount: row.fileCount, totalBytes: row.totalBytes }] as const]
    )
  )
}).pipe(Effect.withSpan('admin.read-bucket-usage'))
