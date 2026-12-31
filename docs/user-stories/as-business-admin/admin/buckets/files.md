# US-ADMIN-BUCKETS-FILES: Browse the files inside a storage bucket

> **Feature Area**: Admin Dashboard API — Storage & Buckets
> **Schemas**:
>
> - API files — `src/domain/models/api/admin/buckets/files.ts`
> - API shared (cursor) — `src/domain/models/api/cursor-pagination.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`bucket.files.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/buckets/:bucketName/files`
>
> **E2E Specs**: `specs/admin/buckets/files.spec.ts`
> **Status**: `[x]` Complete
> **Sibling stories**: [`US-ADMIN-BUCKETS-LIST`](./list.md) (the bucket index) and [`US-ADMIN-BUCKETS-OVERVIEW`](./overview.md) (the aggregate chart). This story is the **drill-in**: once an operator clicks a bucket in the index, they browse the individual files. The three endpoints compose the storage tab.

---

## Overview

The bucket **file browser** read endpoint. The console's storage view is three layers: the **index** (`GET /api/admin/buckets` — one row per bucket, `US-ADMIN-BUCKETS-LIST`), the **aggregate chart** (`GET /api/admin/buckets/overview` — `{ totals, series }`, `US-ADMIN-BUCKETS-OVERVIEW`), and this **drill-in** — once the operator clicks a bucket, they see and triage the individual files inside it.

It is a **higher-volume** read than the index (a bucket can hold thousands of files where an app holds a handful of buckets) with its own sort and type filter, so it has a dedicated endpoint shape rather than bloating the index item.

### Data source: `system.file_storage_metadata` (NOT `StorageService.list`)

Every uploaded file already persists a metadata row in the
`system.file_storage_metadata` table (Drizzle:
`src/infrastructure/database/drizzle/schema/storage.ts` (postgres) +
`schema-sqlite/storage.ts` (sqlite)). The columns this endpoint projects:

| Column       | Item field  | Notes                                                |
| ------------ | ----------- | ---------------------------------------------------- |
| `id`         | (cursor)    | Unique PK — the deterministic cursor tie-break       |
| `key`        | `key`       | Unique storage key (download-route segment)          |
| `filename`   | `filename`  | Original upload filename                             |
| `mime_type`  | `mimeType`  | Recorded MIME type — drives the `type` filter        |
| `size`       | `size`      | Byte size (int)                                      |
| `created_at` | `createdAt` | ISO 8601 (timestamptz on PG, timestamp_ms on SQLite) |

Reading the table directly gives a deterministic `(<sortKey>, id)` cursor seek and surfaces `createdAt` + `mimeType`, which `StorageService.list` does not return.

### No soft-delete on files

The `file_storage_metadata` table has **no `deletedAt` / soft-delete column**.
Deletes are hard deletes (the row is removed). So — unlike the bucket _index_
(`US-ADMIN-BUCKETS-LIST`, whose shared admin shape carries an always-null
`_admin.deletedAt` and an `?include_deleted` parameter that changes nothing) —
this file endpoint has **no `include_deleted` knob and no `deletedAt` field**. A file is either present (a
row exists) or gone (no row). This is a deliberate divergence from the index
contract, backed by the schema.

### No `_admin` envelope on file items

The canonical `_admin` envelope (ADR-012 D3) exists to make an admin endpoint a
**superset** of a public counterpart — nesting operator-only extras under
`_admin` so the public and admin shapes never drift. A stored file's metadata
row has **no public counterpart** (files are downloaded via signed/scoped routes,
never publicly listed), so there is nothing to be a superset of. The file item
is therefore a **flat admin-only projection** — no `_admin`, no `lastModifiedBy`,
no `deletedAt`. (Contrast: the bucket _index_ item DOES use `_admin` because a
bucket is a first-class resource the envelope's `lastModifiedBy`/`deletedAt`/
`metadata` slots describe.)

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven platform must let operators answer "what is
actually _in_ this bucket, and which files are eating my disk?" without shelling
into the object store or running raw SQL. The bucket index answers "how big is
each bucket"; this endpoint answers "show me the files, sorted by size so I can
find the runaway upload, filtered to images so I can audit user content." It is
the operator's hands-on storage-triage surface and a foundational input to the
GDPR/SOC2 review flow (enumerate every stored file in the audit window).

---

## US-ADMIN-BUCKETS-FILES: Browse the files inside a storage bucket

> **Three personas** — same endpoint, three role contexts. RBAC tiers set by
> ADR-012: `admin`, `operator`, and `auditor` may all read; `member` and
> unauthenticated callers get an anti-enumeration 404.

**As a** Sovrium admin, **I want to** browse the files inside a storage bucket
with their key, filename, size, type, and upload date — sorted by size or date —
**so that** I can find the runaway upload eating my disk and decide what to prune
before the host runs out of space.

**As a** Sovrium operator, **I want to** filter the file list by mimeType (e.g.
only `image/` files) and page through it, **so that** I can scope my triage to a
single content class without scrolling past thousands of unrelated rows.

**As a** Sovrium auditor, **I want to** enumerate every file in a bucket during a
compliance review, **so that** my SOC2 / GDPR documentation reflects exactly what
user content was stored during the audit window.

### API Contract

| Endpoint                               | Method | Auth             | Query                                           | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------- | ------ | ---------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/admin/buckets/:bucketName/files` | GET    | admin / operator | `?cursor`, `?limit`, `?sort`, `?order`, `?type` | Returns the canonical `BucketFilesResponse` — `{ items: BucketFileItem[], nextCursor, totalBytes }`. Cursor-paginated (opaque base64, `limit` default 50 / max 200). `sort` = `filename` \| `mimeType` \| `size` \| `createdAt` (default `createdAt`; `date` accepted as a legacy alias of `createdAt`), in the bare form or the `field:direction` form the grid's headers emit; `order` = `asc` \| `desc` (default `desc`); `type` = optional mimeType prefix (`image/`) or exact (`image/png`) filter. `totalBytes` is the bucket-wide total (all files, invariant across pages). Reads `system.file_storage_metadata` directly. Anti-enumeration 404 for any non-admin tier. Emits `bucket.files.queried` (severity `info`, `resource.type === 'bucket'`) on success. |

### An upload answered by a deadline leaves no file

A console upload does not call the store once its request has been answered, and removes the file it just stored if the answer came while it was storing it; its key is always fresh, so nothing another operator uploaded can be removed (`-003`, DEC-1640).

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-BUCKETS-FILES-001                        | `admin` role receives 200 with the canonical file-browser shape (`items` of `{ key, filename, size, mimeType, createdAt }` + `nextCursor` + `totalBytes`)                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-BUCKETS-FILES-002                        | `operator` role receives 200 with the same canonical shape                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-BUCKETS-FILES-004                        | Unauthenticated and `member`-role callers receive 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-BUCKETS-FILES-005                        | Cursor pagination works: `?limit=2` returns two items plus a non-null `nextCursor`; passing it back returns the next page with distinct keys; `totalBytes` is invariant across pages                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-BUCKETS-FILES-006                        | `?sort=size` and `?sort=date` order the page; `?order=asc` / `?order=desc` reverse it (largest/smallest, newest/oldest first)                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-BUCKETS-FILES-007                        | `?type=image/` filters by mimeType prefix; `?type=application/pdf` filters by exact match; an absent type returns an empty page with `totalBytes` unchanged                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-BUCKETS-FILES-008                        | An empty bucket returns a 200 empty page (`items: []`, `nextCursor: null`, `totalBytes: 0`), never a 404/500                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-BUCKETS-FILES-009                        | Successful call emits `bucket.files.queried` with `resource.type === 'bucket'` (not `'bucket.files'`) and the caller's actor block                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-BUCKETS-FILES-010                        | `?q=` finds a file whose name matches even when it lies BEYOND the first page: the search runs over the whole bucket, not over the page the caller holds                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-BUCKETS-FILES-011                        | Search composes with pagination: a page is a page of MATCHES and the cursor walks only the match stream, terminating on it                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-BUCKETS-FILES-012                        | A term matching nothing returns zero files, never the unfiltered bucket; `totalBytes` still describes the whole bucket                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-BUCKETS-FILES-013                        | `?q=` composes with `?type=` (AND) rather than replacing it; an empty / whitespace-only `q` means "no search" and echoes `appliedQuery: null`                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-BUCKETS-FILES-014                        | Matching is case-insensitive on both dialects; `%` and `_` in the term are literal, not wildcards; the applied term is echoed as `appliedQuery`                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-BUCKETS-FILES-015                        | A non-admin caller receives 404 (never 403, never a filtered body) when `?q=` is present                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-BUCKETS-FILES-016                        | The `?type=` prefix filter is case-SENSITIVE and literal, identically on SQLite and PostgreSQL, and agrees with its own exact arm                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-BUCKETS-FILES-UPLOAD-001                 | An admin uploads a file through the console; the request returns 201 and the new file surfaces in the bucket file list                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-BUCKETS-FILES-UPLOAD-002                 | Unauthenticated and `member`-role callers attempting an upload receive 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-BUCKETS-FILES-UPLOAD-003                 | A console upload answered `504` while its file is being stored leaves no file in the bucket once the answer is sent                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-BUCKETS-FILES-REGRESSION                 | Operator browses a bucket end-to-end: list files, sort by size, filter by mimeType, walk a cursor page, and find the resulting `bucket.files.queried` entry in `/api/admin/audit-log` filtered by their `actorId`                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-BUCKETS-FILES-TYPE-FILTER-REGRESSION     | An operator narrows a bucket by content type and gets the same answer on either engine (dual-dialect sibling; was RED on SQLite until the prefix arm stopped folding case)                                                                                                                                                                                                                                                                                                                                                                                                        | [ ]    |
| ADMIN-BUCKETS-FILES-017                        | `?sort=size:desc` / `?sort=size:asc`, the `field:direction` spelling the grid's own column headers emit, sort the page.                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-BUCKETS-FILES-018                        | A sort key outside the supported set is refused with an explicit 400, never a 200 over rows in whatever order the store yielded, which would paint a sort arrow over an arbitrary ordering. Widening what can be SPELLED must not widen what can be SERVED                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-BUCKETS-FILES-SORT-DIALECT-REGRESSION    | An operator sorts the file browser from its column headers in both directions, and an unsupported key is refused                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | [ ]    |
| ADMIN-BUCKETS-FILES-019                        | Every column the grid renders is a column the endpoint can sort: `filename`, `mimeType`, `size` and `createdAt` each order the page in both directions                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-BUCKETS-FILES-020                        | The column names are the canonical sort vocabulary; the legacy `date` spelling is an ALIAS of `createdAt` (identical ordering, not a parallel sort), the `?sort=date&order=desc` pair keeps working, and the unsorted default is unchanged                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-BUCKETS-FILES-021                        | `filename` and `mimeType` order case-INSENSITIVELY and identically on SQLite and PostgreSQL, never the raw byte order SQLite's BINARY collation yields by default                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-BUCKETS-FILES-022                        | Paging a `filename`-sorted bucket returns every file exactly once: the cursor VALUE and the ORDER BY use the same expression, so the seek cannot skip or repeat rows                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-BUCKETS-FILES-SORT-VOCABULARY-REGRESSION | An operator sorts the file browser by every column it offers, in both directions, and pages through the result                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | [ ]    |
| ADMIN-BUCKETS-FILES-023                        | The built-in `system` bucket lists a record attachment stored in a DECLARED bucket, each row carrying `bucket`, `table`, `recordId` and `field`; a loose file linked to no record and stored in a declared bucket is not listed; the declared bucket's own listing is unchanged                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-BUCKETS-FILES-024                        | A file stops appearing in the `system` listing once its record no longer references it: the attachment cell cleared, or the record deleted                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-BUCKETS-FILES-025                        | In the console, the system bucket page shows Bucket, Table, Record and Field columns, and a record attachment stored in a declared bucket fills them with that bucket, the table, the record and the field; a declared bucket's page shows none of the four columns                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-BUCKETS-FILES-026                        | Downloading a record attachment from the system bucket page reaches the bucket that holds the file, not the system bucket, and the browser saves the file under its own name                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-BUCKETS-FILES-027                        | An empty system bucket page reads "No files yet. Documents and images appear here once a record’s attachment field holds one, or use Upload files.", with the Upload files control present and its file input named "Upload files"; an empty declared bucket keeps its own "No files"                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-BUCKETS-FILES-028                        | The system bucket page paints its own description under the page heading (the files Sovrium keeps for the app: record attachments, exports and generated documents) in English and, once the operator chooses French, in French; the heading stays one `h1` in the accessibility tree, and a declared bucket's page does not borrow the sentence                                                                                                                                                                                                                                  | ✅     |
| ADMIN-BUCKETS-FILES-029                        | A declared bucket page paints its own description under the page heading (the files stored in this bucket) in English and French; the heading stays one `h1` in the accessibility tree                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-BUCKETS-FILES-030                        | Browsing a declared bucket's files records a `bucket.files.queried` audit entry whose `resource.id` is that bucket's own id, the id the bucket list publishes for it; browsing the `system` bucket still records the system bucket's id                                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-BUCKETS-FILES-031                        | A console upload to a declared bucket records a `bucket.file.uploaded` audit entry whose `resource.id` is that bucket's own id; an upload to the `system` bucket still records the system bucket's id                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-BUCKETS-FILES-032                        | The system bucket names the record an attachment belongs to by its display name, the name its record sheet heads itself with, such as a quote's reference rather than its note or its id: each listing row carries it as a nullable `recordLabel` beside `recordId`, and the console's Record column reads it                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-BUCKETS-FILES-033                        | The system bucket names the bucket, table and field an attachment belongs to as a person reads them: each listing row carries `bucketLabel` (the name the console's Files list reads the bucket by: `quote-documents` reads `Quote documents`), `tableLabel` (the table's plural label, else its label, else its name, translated into the operator's console language: `Quotes`, `Devis` in French) and `fieldLabel` (the field's label, else its name) beside `bucket`, `table` and `field`, and the console's Bucket, Table and Field columns read them, never the identifiers | ✅     |
| ADMIN-BUCKETS-FILES-034                        | The page names in `sortKeys` the columns the file browser orders by (`filename`, `mimeType`, `size`, `createdAt`), so a grid over it offers a sort on exactly those columns                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-BUCKETS-FILES-SYSTEM-REGRESSION          | An operator meets the empty system bucket page and its description, finds a record attachment there with where it belongs — in the listing and in the console grid — downloads it from the bucket that holds it, and loses it once the record lets go of it                                                                                                                                                                                                                                                                                                                       | [ ]    |
| ADMIN-BUCKETS-FILES-AUDIT-REGRESSION           | An admin browses and uploads to a declared bucket and to the system bucket, and each audit entry names the bucket it touched                                                                                                                                                                                                                                                                                                                                                                                                                                                      | [ ]    |

### The built-in `system` bucket is a view of record-linked files

Every app carries the built-in `system` bucket (`/api/admin/buckets/default/files` answers 404 unless an app declares a bucket by that name). Its listing is NOT the contents of one bucket.
`GET /api/admin/buckets/system/files` returns:

- every file **linked to a record** — a row of `system.file_storage_metadata`
  whose `table_name` / `record_id` / `field_name` are set — **whichever bucket
  holds it**; and
- every file stored in the `system` bucket itself (the fallback of attachment
  fields that name no `bucket:`, and direct uploads to `/api/buckets/system`),
  linked or not.

Each row adds the optional `bucket`, `table`, `recordId` and `field` keys
(`bucketFileItemSchema`). A declared bucket's own listing is unchanged and
omits them. The union matters: listing only the linked rows would silently hide every file stored in the system bucket that no record references.

The linkage is written at record write time and CLEARED when the record stops
referencing the file: the cell is cleared or replaced, or the record is
deleted (`-024`). A deleted record's file no longer names that record, so the
operator is never sent to a record that does not hold it. The console renders
this bucket on its own page (`/buckets/system`) with four extra columns —
Bucket, Table, Record and Field — and keeps its upload control, which stores
into the system bucket itself (`-025` .. `-028`).

Every Files page PAINTS the sentence under its heading (`-028`, `-029`) — the
one data surface that does. The chrome trail already names the page, so the
`h1` stays for assistive technology alone; but the system bucket is a bucket the
operator never declared, whose grid carries four columns no other bucket has,
so it needs explaining on screen. A declared bucket paints a sentence of its own
rather than the collection's. Every other data page keeps both hidden.

### Sort vocabulary

The file browser renders four sortable column headers (`data-buckets-surface.ts`: **File** · **Type** · **Size** · **Modified**), and a click emits `?sort=<field>:<direction>`. Every column the grid offers is a column the endpoint can serve.

**The column names are canonical.** The supported keys are `filename` · `mimeType` · `size` · `createdAt`. `date` is an accepted **legacy alias** of `createdAt` (-006 pins `?sort=date`, with the `?sort=date&order=desc` pair form). It is an alias, not a peer, and -020 asserts it yields the _identical_ ordering. Widening what can be SPELLED must not widen what can be SERVED: a key outside the set is a 400 (`-018`), because a grid painting a sort arrow over an arbitrary ordering is worse than one painting an error.

**Three sites pick the sort column, across two files, and they must not drift:**

1. `bucket-files.ts` → `cursorValueForItem` — the cursor VALUE
2. `admin-bucket-files-repository-live.ts` → `buildCursorConditions` — the seek
3. `admin-bucket-files-repository-live.ts` → `listFilesImpl` — the ORDER BY

A cursor value that disagrees with the ORDER BY still answers 200 and still looks perfectly sorted on any single page, while silently skipping or repeating rows across pages. -022 walks the pages, which is the only way to catch it.

**The collation is not a detail.** The two engines disagree about string order by default — SQLite's BINARY collation yields raw byte order (uppercase before lowercase), PostgreSQL under the usual `en_US.UTF-8` yields dictionary order. -021 pins **case-insensitive** ordering on both: it is what an operator reading an alphabetical list expects, it is the one portable spelling (`lower(col)` — the same fold the search path uses), and it means the browser does not change its ordering when an instance moves between engines. The `(sortKey, id)` tie-break carries names that are equal under `lower()`, so the cursor stays strictly monotonic.

### Free-text search (`?q=`)

This endpoint is cursor-paginated, so a grid holds one page; the term is applied by the server over the whole bucket, never over the page the caller holds.

**What `q` searches**: `filename` and `key`, as a case-insensitive literal substring.

- `filename` is what the operator reads; `key` is the path segment they may have pasted from a download URL or a log line.
- `mimeType` is deliberately **excluded** — it has a precise filter of its own (`type`). Folding it into free text would make `?q=png` return every PNG in the bucket, drowning the one file the operator wanted under a category match they did not ask for. The two knobs AND together instead.

**Semantics** (shared with every admin list built on the `q` contract of `src/domain/models/api/search-term.ts`):

| Input                    | Meaning                           |
| ------------------------ | --------------------------------- |
| omitted / empty / spaces | no search — the unfiltered page   |
| `logo`                   | search for `logo` (trimmed)       |
| over 200 characters      | **400**, never silently truncated |

Matching is case-insensitive on **both** dialects via `containsInsensitive` (`lower(col) LIKE lower(pattern)`). `%` and `_` inside the operator's term are matched **literally**. The term is bound as a parameter, never interpolated (S3).

**Honesty rule**: a term that cannot match returns **zero** rows. Returning the unfiltered bucket would claim every file matched.

`totalBytes` is NOT narrowed by `q` — the quota bar answers "how full is this bucket", which a search does not change.

### The `?type=` filter answers the same on both engines (`-016`)

The prefix arm (`image/`) is case-SENSITIVE and literal on SQLite and PostgreSQL alike, and agrees with the exact arm (`image/png`): one knob cannot hold two case rules. A bare `LIKE` is not a neutral operator — case-SENSITIVE on PostgreSQL, ASCII-case-INSENSITIVE on SQLite — so `buildTypeConditions` (`src/infrastructure/database/repositories/buckets/admin-bucket-files-repository-live.ts`) does not rely on it. `?type=IMAGE/` answers an empty page, and so does `?type=image%/`: a `%` in the filter is a character, not a wildcard.

### Which bucket an audit entry names (`-030`, `-031`)

An audit entry names the bucket in the URL, by the same id the bucket list publishes for it (`bucketIdForName`); the `system` bucket has a fixed id, which is what `bucketIdForName('system')` returns. The bucket list and overview entries carry the system bucket's id: those endpoints read every bucket at once, so no single declared bucket is the resource they touched.

### E2E spec ID → file mapping

| Spec ID range                                                                                                            | Spec file                           |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| ADMIN-BUCKETS-FILES-001 .. ADMIN-BUCKETS-FILES-033 + UPLOAD-001/-002 + REGRESSION + SYSTEM-REGRESSION + AUDIT-REGRESSION | `specs/admin/buckets/files.spec.ts` |

### Implementation References

- **API Schema (files)**: `src/domain/models/api/admin/buckets/files.ts`
- **API Shared (cursor pagination)**: `src/domain/models/api/cursor-pagination.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`bucket.files.queried`)
- **Drizzle source (read target)**: `src/infrastructure/database/drizzle/schema/storage.ts` (postgres) + `src/infrastructure/database/drizzle/schema-sqlite/storage.ts` (sqlite)
- **Route**: `src/presentation/api/admin/buckets-routes.ts` → `handleListBucketFiles`
- **Repository**: port `src/application/ports/repositories/buckets/admin-bucket-files-repository.ts`; live `src/infrastructure/database/repositories/buckets/admin-bucket-files-repository-live.ts`; use-case `src/application/use-cases/admin/bucket-files.ts`
- **E2E Spec**: `specs/admin/buckets/files.spec.ts`

---

## Out of scope

- **Deleting a file from the console.**
- **Bucket index + overview** — `US-ADMIN-BUCKETS-LIST` and `US-ADMIN-BUCKETS-OVERVIEW` (siblings).

---

## Implementation Notes

- **Deterministic cursor seek**: The cursor encodes the last seen
  `{ <sortKey>, id }` tuple (base64, opaque per the cursor-pagination shared
  schema). `id` (the unique `file_storage_metadata.id`) is the tie-breaker so two
  files with an identical `createdAt` or `size` never collapse into one cursor
  position. The repository fetches `limit + 1` rows so the use-case can derive
  `nextCursor` (non-null only when a `limit + 1`-th row existed).

- **`totalBytes` is bucket-wide, not page-wide**: It is `SUM(size)` over every
  file in the bucket — independent of the page slice AND of the `type` filter
  (the operator's quota bar shows total usage, which the filter must not change).
  The specs assert
  `secondPage.totalBytes === firstPage.totalBytes` and that an absent-type filter
  leaves `totalBytes` at the bucket total.

- **mimeType `type` filter semantics**: A trailing-slash value (`image/`) matches
  by prefix (`mime_type LIKE 'image/%'`); a full type (`image/png`) matches
  exactly (`mime_type = 'image/png'`). Use Drizzle parameter binding for the
  value (S3) — never string-concatenate the filter into SQL. The empty/absent
  case is "all types".

- **Empty bucket is an empty page, not an error**: A fresh install opens the
  browser to a bucket with zero rows. The contract is `200 { items: [],
nextCursor: null, totalBytes: 0 }` (ADMIN-BUCKETS-FILES-008).

- **Anti-enumeration 404 (S1)**: the `/api/admin/buckets/*` wildcard `requireAdminTier` gate. Unauthenticated AND signed-in non-admin-tier (`member`) callers receive 404 —
  never 401/403 — so the admin route surface is not enumerable.
- **Both engines**: The data source is the `file_storage_metadata` table (present in
  both dialects); the sort + filter + aggregate are portable query-builder
  operations. `createdAt` is `timestamptz` on PG and `timestamp_ms` on SQLite —
  the use-case owns ISO 8601 normalization (`Date | string` → ISO), exactly as
  the forms use-case does for `submittedAt`.

---

## Resolved decisions

| #   | Decision                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------- |
| F1  | RBAC: admin / operator / auditor may read; `member` + unauthenticated → 404 (ADR-012)                                  |
| F2  | Emits `bucket.files.queried` with `resource.type === 'bucket'` (not `bucket.files`), the uniform bucket-domain type    |
| F3  | **No `_admin` envelope** on file items — files have no public counterpart to be a superset of (ADR-012 D3)             |
| F4  | **No `deletedAt` / `include_deleted`** — `file_storage_metadata` has no soft-delete column                             |
| F5  | Data source is `file_storage_metadata` read directly, NOT `StorageService.list`                                        |
| F6  | `totalBytes` is bucket-wide (all files), invariant across pages and across the `type` filter                           |
| F7  | `sort` ∈ {`filename`, `mimeType`, `size`, `createdAt`}, default `createdAt`; `order` ∈ {`asc`, `desc`}, default `desc` |
| F8  | `type` filter: trailing-slash → prefix match; full type → exact match                                                  |
