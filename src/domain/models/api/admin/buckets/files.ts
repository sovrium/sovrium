/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * API contract for `GET /api/admin/buckets/:bucketName/files`.
 *
 * The bucket **file browser** read endpoint: a cursor-paginated, sortable,
 * mimeType-filterable enumeration of every stored file in a bucket, backed by
 * the `system.file_storage_metadata` projection (NOT the N+1
 * `StorageService.list('') + getMetadata(key)` walk the legacy basic handler
 * used). Powers the admin dashboard's `/_admin/data/buckets` file browser.
 *
 * Source story: [internal ref]
 *
 * **Why a sibling to list.ts and overview.ts**: the list endpoint
 * (`./list.ts`) is the bucket *index* — one row per bucket with aggregate
 * `_admin.metadata: { fileCount, totalBytes }` badges. The overview endpoint
 * (`./overview.ts`) is the aggregate *chart*. This endpoint is the *drill-in*:
 * once an operator clicks a bucket, they need to see the individual files —
 * which is a higher-volume read with its own cursor + sort + filter surface.
 * The three endpoints together compose the storage tab: index → chart →
 * file browser.
 *
 * **No `_admin` envelope** (unlike `./list.ts`): the `_admin` envelope
 * ([internal ref] D3) exists to make an admin endpoint a SUPERSET of a public
 * counterpart — it nests operator-only extras under `_admin` so the public and
 * admin shapes never drift. A stored file's metadata row has **no public
 * counterpart** (files are accessed by signed/scoped download routes, never
 * listed publicly), so there is nothing to be a superset of. The file item is
 * therefore a flat admin-only projection of the metadata row — no `_admin`,
 * no `deletedAt` (the `file_storage_metadata` table has no soft-delete column;
 * see the user story's "No soft-delete" note).
 *
 * @see ./list.ts — sibling bucket-index endpoint (uses the `_admin` envelope)
 * @see ./overview.ts — sibling aggregate-chart endpoint
 * @see ../../combinators/cursor-pagination.ts — opaque base64 cursor contract
 * @see ../audit-log/action-catalog.ts — `bucket.files.queried` (resource.type `bucket`)
 */

import { Schema } from 'effect'
import { looseIsoDateTime } from '@/domain/kernel/config-parsing/formats'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import {
  cursorPaginationQuerySchema,
  cursorPaginationResponseSchema,
} from '../../cursor-pagination'
import { withDefault } from '../../schema-defaults'
import { appliedQuerySchema, searchTermSchema } from '../../search-term'
import { sortKeysSchema } from '../../sort-keys'

/**
 * Sort key for the file browser — one per COLUMN the browser renders.
 *
 * The keys ARE the column field names (`filename` | `mimeType` | `size` |
 * `createdAt`), and that identity is the contract. The grid declares four
 * sortable columns and serialises a header click as `?sort=<field>:<direction>`,
 * so a key the enum does not carry answers 400 where the operator asked for an
 * ordering. Three of the four did exactly that for as long as the enum spelled
 * its date key `date` while the column spelled the same thing `createdAt` — a
 * vocabulary disagreeing with itself. Adding a column to the browser means
 * adding its field here AND to `sortColumnExpression` in the repository.
 *
 * Default `createdAt` (newest uploads first is the operator's mental model on
 * opening a bucket) — the same ordering the old `date` default produced,
 * re-spelled rather than re-pointed. `date` is still ACCEPTED, as a legacy alias
 * normalised away before it reaches this enum, so exactly one spelling exists
 * downstream of the route (see {@link normalizeBucketFilesSortKey}).
 *
 * The server seeks the next cursor page deterministically by the
 * `(<sortKey>, id)` tuple — `id` (the unique `file_storage_metadata.id`) is
 * the tie-breaker, so two files with the same `createdAt`, `size` or folded name
 * never collapse into one cursor position. The same list is the answer's
 * `sortKeys`, so a grid offers a sort on exactly these columns.
 */
export const BUCKET_FILES_SORT_FIELDS = ['filename', 'mimeType', 'size', 'createdAt'] as const

export const bucketFilesSortSchema = Schema.Literals(BUCKET_FILES_SORT_FIELDS)
  .annotate({
    description:
      'File-browser sort key, one per rendered column: `filename`, `mimeType`, `size`, `createdAt`. Default `createdAt` (newest-first). The legacy spelling `date` is accepted as an alias of `createdAt`. The two string keys order case-insensitively, identically on both engines. Combined with `order`, drives the deterministic `(<sortKey>, id)` cursor seek.',
  })
  .pipe(withDefault('createdAt'))

/**
 * Legacy sort spellings still accepted, mapped to their canonical column name.
 *
 * `date` predates the four-column vocabulary and is the spelling this endpoint's
 * own older specs document, so retiring it would break operator bookmarks for no
 * gain. It is an ALIAS and not a peer: it is rewritten to `createdAt` before
 * validation, which is what makes the two spellings provably ONE sort rather
 * than two that merely both answer 200. Two independent spellings of one column
 * is precisely the drift that produced the defect this vocabulary closes.
 */
const BUCKET_FILES_SORT_ALIASES: Readonly<Record<string, string>> = { date: 'createdAt' }

/**
 * Rewrite a legacy sort key to its canonical column name; leave anything else
 * exactly as it arrived.
 *
 * Deliberately NOT a widening. An unknown key passes through untouched and then
 * fails {@link bucketFilesSortSchema}, so it still answers 400 rather than being
 * served in whatever order the store happened to yield: widening what can be
 * SPELLED must not widen what can be SERVED.
 */
export function normalizeBucketFilesSortKey(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  return BUCKET_FILES_SORT_ALIASES[raw] ?? raw
}

/**
 * Sort direction. Default `desc` (newest / largest first), matching the
 * cursor-pagination convention of descending recency.
 */
export const bucketFilesOrderSchema = Schema.Literals(['asc', 'desc'])
  .annotate({
    description:
      'Sort direction. Default `desc` (newest-first for `date`, largest-first for `size`).',
  })
  .pipe(withDefault('desc'))

/**
 * The file itself, in the shape a record's attachment value has: its key, its
 * type and the address a signed-in reader fetches it at. A page component that
 * draws an attachment — a card's `image` child bound to `$record.file` — draws
 * this one the same way, and so only when it is an image.
 */
const bucketFileReferenceSchema = Schema.Struct({
  key: Schema.String.annotate({ description: 'The storage key, as `key` above.' }),
  mimeType: Schema.String.annotate({ description: 'The MIME type, as `mimeType` above.' }),
  url: Schema.String.annotate({
    description:
      'The file route that serves the bytes to a signed-in reader: `/api/buckets/<bucket>/files/<key>`, through the bucket that holds the file.',
  }),
}).annotate({
  description:
    'The file as an attachment value (`key`, `mimeType`, `url`), so a component that draws an attachment can draw it. Present on every row of the file-browser listing; absent from the upload echo.',
})

/**
 * A single file row in the browser. Flat projection of
 * `system.file_storage_metadata` — admin-only, no public counterpart, so no
 * `_admin` envelope (see file-level docstring).
 *
 * Field selection is the operator's at-a-glance triage set: the storage `key`
 * (the path segment used by the download route), the human `filename`, the
 * byte `size` (for the quota mental model), the `mimeType` (for the `type`
 * filter + an icon hint), and the `createdAt` upload timestamp.
 */
export const bucketFileItemSchema = Schema.Struct({
  key: Schema.String.annotate({
    description:
      'Unique storage key for this file (the `file_storage_metadata.key` column, the path segment used by the file download route). Stable across the file lifetime.',
  }).pipe(Schema.check(Schema.isMinLength(1))),
  filename: Schema.String.annotate({
    description: 'Original filename supplied at upload time (`file_storage_metadata.filename`).',
  }).pipe(Schema.check(Schema.isMinLength(1))),
  size: Schema.Int.annotate({
    description: 'File size in bytes (`file_storage_metadata.size`).',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  mimeType: Schema.String.annotate({
    description:
      'MIME content type recorded at upload (`file_storage_metadata.mime_type`), e.g. `image/png`, `application/pdf`. Used by the `type` filter and the dashboard icon hint.',
  }).pipe(Schema.check(Schema.isMinLength(1))),
  createdAt: looseIsoDateTime({
    description: 'ISO 8601 UTC timestamp of the upload (`file_storage_metadata.created_at`).',
  }),
  file: optionalField(bucketFileReferenceSchema),
  bucket: optionalField(
    Schema.String.annotate({
      description:
        "The bucket that holds the file: the one the attachment cell's URL names, or the attachment column's own bucket when the cell stores a bare key. Present on the built-in `system` bucket listing, which gathers every file a live record links to, whichever bucket stores it. Not stored beside the file: derived when the listing is read, from the attachment cells of live records.",
    })
  ),
  bucketLabel: optionalField(
    Schema.String.annotate({
      description:
        'That bucket as a person reads it, the same name the bucket list gives it (`label`): a bucket declares no label, so it is its name made readable, e.g. `Quote documents`. Present whenever `bucket` is. Display text only; `bucket` stays the address.',
    })
  ),
  table: optionalField(
    Schema.String.annotate({
      description:
        'The table of the record whose attachment cell references this file. Present on the built-in `system` bucket listing. Derived when the listing is read, from the attachment cells of live records (soft-deleted records are excluded), so a cleared cell or a deleted record simply stops being listed.',
    })
  ),
  tableLabel: optionalField(
    Schema.String.annotate({
      description:
        "That table as a person reads it, in the operator's console language: its declared `labelPlural`, else its `label`, else its name. Present whenever `table` is. Display text only; `table` stays the address.",
    })
  ),
  recordId: optionalField(
    Schema.String.annotate({
      description:
        'The id of the record whose attachment cell references this file, as a string. Present on the built-in `system` bucket listing. Derived when the listing is read, from the attachment cells of live records.',
    })
  ),
  recordLabel: optionalField(
    Schema.String.annotate({
      description:
        'That record as a person names it: the first title field (text, email, URL or phone) holding a value, e.g. a quote number, else its id. Present whenever `recordId` is. Display text only; `recordId` stays the address.',
    })
  ),
  field: optionalField(
    Schema.String.annotate({
      description:
        'The attachment field whose cell references this file. Present on the built-in `system` bucket listing. Derived when the listing is read, from the attachment cells of live records.',
    })
  ),
  fieldLabel: optionalField(
    Schema.String.annotate({
      description:
        "That field as a person reads it, in the operator's console language: its declared `label`, else its name. Present whenever `field` is. Display text only; `field` stays the address.",
    })
  ),
}).annotate({ identifier: 'BucketFileItem' })

/**
 * Query schema for `GET /api/admin/buckets/:bucketName/files`.
 *
 * Extends the canonical cursor-pagination contract (`cursor`, `limit` —
 * default 50, max 200) with three file-browser knobs:
 *
 * - `sort` — `size` | `date` (default `date`). The column the page orders by
 *   (and the column the cursor seeks on).
 * - `order` — `asc` | `desc` (default `desc`).
 * - `type` — optional mimeType filter. Matches by **prefix** when the value
 *   ends in `/` (e.g. `image/` matches every image), or **exact** otherwise
 *   (e.g. `image/png` matches only PNGs). Empty / omitted = "all types".
 * - `q` — optional free-text search over `filename` and `key` (see below).
 *
 * ## What `q` searches here, and what it deliberately does not
 *
 * `filename` is what the operator reads in the browser; `key` is the storage
 * path segment they may have pasted from a download URL or a log line. Both are
 * matched as a case-insensitive substring.
 *
 * `mimeType` is deliberately EXCLUDED. It already has a precise filter of its
 * own (`type`), and folding it into free text would make `?q=png` return every
 * PNG in the bucket — drowning the one file the operator was actually looking
 * for under a category match they did not ask for. The two knobs compose with
 * AND instead: `?type=image/&q=logo` is "images whose name contains logo".
 */
export const bucketFilesQuerySchema = Schema.Struct({
  ...cursorPaginationQuerySchema.fields,
  sort: bucketFilesSortSchema,
  order: bucketFilesOrderSchema,
  type: optionalField(
    Schema.String.annotate({
      description:
        'Optional mimeType filter. A trailing-slash value (`image/`) matches by prefix; a full type (`image/png`) matches exactly. Omit for "all types".',
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
  q: searchTermSchema.annotate({
    description:
      'Optional free-text search over the file `filename` and storage `key`, as a case-insensitive literal substring. Composes with `type` (AND) and with the cursor, so the page is a page of MATCHES. `mimeType` is intentionally not searched; use `type` for that. Empty / whitespace-only means "no search".',
  }),
})

/**
 * Response schema for `GET /api/admin/buckets/:bucketName/files`.
 *
 * The canonical cursor-paginated envelope (`items`, `nextCursor`) **extended
 * with a sibling `totalBytes`** — the bucket's total stored bytes across ALL
 * files (not just the current page). Carried alongside the page so the file
 * browser's quota bar renders without a second round-trip to `/api/admin/buckets`
 * (per the user story's contract). `totalBytes` is invariant across pages —
 * paginating does not change the bucket total.
 */
export const bucketFilesResponseSchema = Schema.Struct({
  ...cursorPaginationResponseSchema(bucketFileItemSchema).fields,
  totalBytes: Schema.Int.annotate({
    description:
      "Sum of all stored file sizes (bytes) in this bucket across every page, NOT just the current page, and NOT narrowed by `type` or `q`. Lets the file browser render its quota bar without a second query to `/api/admin/buckets`. Invariant across pagination AND across filtering: the quota bar answers 'how full is this bucket', which a search does not change. Mirrors the bucket's `_admin.metadata.totalBytes` from the list endpoint.",
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  appliedQuery: appliedQuerySchema,
  sortKeys: sortKeysSchema,
}).annotate({ identifier: 'BucketFilesResponse' })

/**
 * TypeScript types inferred from the schemas.
 * @public
 */
export type BucketFilesSort = typeof bucketFilesSortSchema.Type
/** @public */
export type BucketFilesOrder = typeof bucketFilesOrderSchema.Type
export type BucketFileItem = typeof bucketFileItemSchema.Type
/** @public */
export type BucketFilesQuery = typeof bucketFilesQuerySchema.Type
/** @public */
export type BucketFilesResponse = typeof bucketFilesResponseSchema.Type
