# US-ADMIN-BUCKETS-LIST: List storage buckets with admin envelope

> **Feature Area**: Admin Dashboard API — Storage & Buckets
> **Schemas**:
>
> - API list — `src/domain/models/api/admin/buckets/list.ts`
> - API shared — `src/domain/models/api/admin/envelope/admin-envelope.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`bucket.list.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/buckets`
>
> **E2E Specs**: `specs/admin/buckets/list.spec.ts`
> **Status**: `[x]` Complete
> **Sibling story**: [`US-ADMIN-BUCKETS-OVERVIEW`](./overview.md), the aggregate chart of the same storage tab.

---

## Overview

`GET /api/admin/buckets` lists the app's storage buckets: cursor-paginated, with a `?provider=` filter; `?include_deleted=` is accepted and changes nothing. Each item carries the canonical `_admin` envelope with domain-specific `_admin.metadata: { fileCount, totalBytes }`. It emits `bucket.list.queried` on success.

The storage tab of the console renders this list alongside the aggregate chart of [`US-ADMIN-BUCKETS-OVERVIEW`](./overview.md).

### Vision alignment (docs/vision/VISION.md)

Operators must be able to answer "how much storage am I using, and where?" without shelling into the database or the underlying object store: storage usage now, by bucket and by provider, with enough history to spot anomalies before the disk fills.

---

## US-ADMIN-BUCKETS-LIST: List storage buckets with admin envelope

> **Three personas** — same endpoint, three role contexts. RBAC tiers
> are set by ADR-012; the operator and auditor tiers read the identical response shape.

**As a** Sovrium admin, **I want to** list every storage bucket configured for
this Sovrium instance with per-bucket file counts and byte totals,
**so that** I can spot which bucket is consuming disk before the host
runs out of space and identify which buckets need lifecycle policies.

**As a** Sovrium operator, **I want to** read the same list filtered by
provider, **so that** I can scope my triage to a single backend (e.g. "show
me only S3 buckets so I can verify region drift").

**As a** Sovrium auditor, **I want to** read the bucket list, **so that** my
SOC2 / GDPR review documentation reflects every bucket the app exposes: the
built-in `system` one and each declared one. A bucket cannot be soft-deleted,
so `?include_deleted=true` answers the same list; a bucket removed from the
configuration leaves it.

### API Contract

| Endpoint             | Method | Auth             | Query                                                | Notes                                                                                                                                                                                                                                                                                                                                               |
| -------------------- | ------ | ---------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/buckets` | GET    | admin / operator | `?cursor`, `?limit`, `?provider`, `?include_deleted` | Returns the canonical `BucketsListResponse` (cursor-paginated list of `BucketAdminItem`). Anti-enumeration 404 for any non-admin tier. Emits `bucket.list.queried` audit event on success (severity: `info`). Each item carries `_admin.metadata: { fileCount, totalBytes }`. The audit emit's `resource.type` is **`bucket`** (not `bucket.list`). |

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-BUCKETS-LIST-001        | `admin` role receives 200 with the canonical list shape                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-BUCKETS-LIST-002        | `operator` role receives 200 with the same canonical shape                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-BUCKETS-LIST-004        | Unauthenticated and `member`-role callers receive 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-BUCKETS-LIST-005        | Cursor pagination works: `?limit=1` returns one item plus a non-null `nextCursor`; passing the cursor back returns the next page; final page returns `nextCursor: null`                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-BUCKETS-LIST-006        | Each item carries the `_admin` envelope with `metadata.fileCount` and `metadata.totalBytes` populated for the bucket                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-BUCKETS-LIST-007        | `?include_deleted`, `true` or `false`, is accepted without a 400 and changes nothing: the same buckets in the same order, every `_admin.deletedAt` null, because a bucket is built in or declared and cannot be soft-deleted                                                                                                                                                                                                | ✅     |
| ADMIN-BUCKETS-LIST-008        | `?provider=s3` filters the list to S3 buckets only; other provider values filter analogously                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-BUCKETS-LIST-009        | Successful call emits `bucket.list.queried` with `resource.type === 'bucket'` (not `'bucket.list'`) and the caller's actor block                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-BUCKETS-LIST-010        | `items` list the built-in `system` bucket FIRST, then one item per bucket declared in `app.buckets` in declaration order: distinct ids, the system bucket keeping its fixed id, all resolving to the single env-configured provider, and no `default` item                                                                                                                                                                  | ✅     |
| ADMIN-BUCKETS-LIST-011        | Each item's `_admin.metadata.{fileCount,totalBytes}` counts only the files recorded in THAT bucket: a declared bucket nobody uploaded to reports zero, not the instance total                                                                                                                                                                                                                                               | ✅     |
| ADMIN-BUCKETS-LIST-012        | Each item states the upload rules its configuration declares (`public`, `maxFileSize` in bytes and `allowedMimeTypes` verbatim, wildcards included), and a bucket that declares none reads `public: false`, `maxFileSize: null`, `allowedMimeTypes: null`, as the built-in `system` bucket always does                                                                                                                      | ✅     |
| ADMIN-BUCKETS-LIST-013        | Each item carries a `label` in the operator's console language: the built-in `system` bucket reads `System` for an English operator and `Système` for one reading the console in French, on the index, on `GET /api/admin/buckets/system` and on the console sidebar's Files row, as the agents index labels the built-in agent; a declared bucket keeps its name made readable (`quote-documents` reads `Quote documents`) | ✅     |
| ADMIN-BUCKETS-LIST-014        | A bucket declaring a `description` carries it on its `GET /api/admin/buckets` item, word for word, and a bucket declaring none carries no `description` key                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-BUCKETS-LIST-REGRESSION | Operator can list buckets, drill into per-bucket detail (via `_admin.metadata`), and find the resulting `bucket.list.queried` entry in `/api/admin/audit-log` filtered by their `actorId`                                                                                                                                                                                                                                   | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                 | Spec file                          |
| ------------------------------------------------------------- | ---------------------------------- |
| ADMIN-BUCKETS-LIST-001 .. ADMIN-BUCKETS-LIST-014 + REGRESSION | `specs/admin/buckets/list.spec.ts` |

### The built-in `system` bucket leads the list

Every app carries the built-in `system` bucket without declaring it. It is the
storage fallback for attachment fields that name no `bucket:`, and it is the
console's view of every file linked to a record, whichever bucket holds it (see
[`files.md`](./files.md)). The list therefore enumerates it FIRST, then every
declared bucket in declaration order: an app declaring three buckets sees four
items. It keeps the fixed id `00000000-0000-4000-8000-000000000001` that its audit entries carry. The name `system` is reserved, so no declaration can shadow it; `default` is an ordinary bucket name and is never listed unless an app declares it.

`ADMIN-BUCKETS-LIST-010` pins the enumeration; its sibling
`ADMIN-BUCKETS-OVERVIEW-011` pins the same set as the `totals.buckets` scalar,
so the count and the list it summarises cannot drift apart.

### Usage is per bucket

Every stored object records the bucket it was written through, so `ADMIN-BUCKETS-LIST-011` requires each item's `fileCount` / `totalBytes` to count only that bucket's
files. The overview's `totals.files` / `totalBytes` stay the instance-wide
figures (`ADMIN-BUCKETS-OVERVIEW-011`).

### Implementation References

- **API Schema (list)**: `src/domain/models/api/admin/buckets/list.ts`
- **API Shared (`_admin` envelope)**: `src/domain/models/api/admin/envelope/admin-envelope.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`bucket.list.queried`)
- **Route handler**: `src/presentation/api/admin/buckets-routes.ts`
- **E2E Spec**: `specs/admin/buckets/list.spec.ts`

---

## Out of scope

- **Storage overview endpoint** — `US-ADMIN-BUCKETS-OVERVIEW` (sibling).
- **Files inside a bucket** (`GET /api/admin/buckets/:bucketName/files`) — `US-ADMIN-BUCKETS-FILES`, a higher-volume read with its own cursor and filter shape.
- **Bucket lifecycle policies** (TTL-based deletion of old uploads).

---

## Implementation Notes

- **Resource type**: the audit entry carries `resource.type === 'bucket'`, not `bucket.list`, so `/api/admin/audit-log?resourceType=bucket` returns every bucket-domain action.
- **`_admin.metadata` is optional in the envelope, populated in the bucket domain**: buckets always populate it so the storage tab shows file counts and byte totals without a second round-trip. The canonical envelope stays domain-agnostic.
- **`include_deleted` is accepted and changes nothing**: four admin lists declare the parameter (automation runs, forms, form submissions and buckets) and only the form submissions list honours it. Sending it here is never a 400. A bucket is built in or declared in the configuration, so none can be soft-deleted, the read never looks at the flag, and `_admin.deletedAt` is null on every item.
- **Cursor stability across pagination**: ADMIN-BUCKETS-LIST-005 asserts the `?limit=1` → next-page → end-of-stream contract. The cursor is deterministic and opaque (base64); the spec asserts behaviour, not encoding.

---

## Resolved decisions

| #   | Decision                                                                          | Source     |
| --- | --------------------------------------------------------------------------------- | ---------- |
| C1  | RBAC: `auditor` is the minimum tier — read is allowed for all three admin tiers   | ADR-012    |
| C2  | Anti-enumeration 404 for non-admin tiers and unauthenticated callers              | ADR-012    |
| C3  | Emits `bucket.list.queried` with `resource.type === 'bucket'` (not `bucket.list`) | This story |
| C6  | `_admin.metadata` is optional in the envelope, populated in the bucket domain     | ADR-012 D3 |
