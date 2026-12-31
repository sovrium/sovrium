# US-ADMIN-BUCKETS-OVERVIEW: Storage overview with period preset

> **Feature Area**: Admin Dashboard API — Storage & Buckets
> **Schemas**:
>
> - API overview — `src/domain/models/api/admin/buckets/overview.ts`
> - API shared (period preset) — `src/domain/models/api/admin/envelope/period-preset.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`bucket.overview.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/buckets/overview`
>
> **E2E Specs**: `specs/admin/buckets/overview.spec.ts`
> **Status**: `[x]` Complete
> **Sibling story**: [`US-ADMIN-BUCKETS-LIST`](./list.md) the cursor-paginated bucket list of the same storage tab.

---

## Overview

`GET /api/admin/buckets/overview` is the aggregate half of the console's storage tab, in the overview shape the automations, users and tables overviews share:

- **`totals`** — `files`, `totalBytes`, `buckets` (the built-in `system` bucket plus the declared ones) and `by_provider`, which partitions the bucket count.
- **`series`** — per-interval upload counts and byte totals over the `?period=` window, letting operators answer "did the storage spike this morning?" without shelling into the database.

### Vision alignment (docs/vision/VISION.md)

Operators must be able to answer "how much storage am I using, and where?" without shelling into the database or the underlying object store: storage usage now, segmented by provider, with enough history to spot anomalies before the disk fills.

---

## US-ADMIN-BUCKETS-OVERVIEW: Storage overview with period preset

> **Three personas** — same endpoint, three role contexts. The operator and auditor tiers read the identical response shape.

**As a** Sovrium admin, **I want to** read the storage overview for the rolling
24h / 7d / 30d window, **so that** I can spot upload spikes, compute the
day-over-day storage growth rate, and decide whether to provision more
disk or trigger a lifecycle policy.

**As a** Sovrium operator, **I want to** see the per-provider bucket breakdown
in the same response, **so that** I can spot drift (e.g. "production is
supposed to be all-S3 but the breakdown shows 1 local bucket") and
correlate it with an incident timeline.

**As a** Sovrium auditor, **I want to** see the time-bucketed upload history
for the last 30 days, **so that** I can review storage growth during a
compliance pass without writing my own aggregation query — and know which
question the numbers answer, so I do not cite a chart that is measuring
something else.

### API Contract

| Endpoint                      | Method | Auth             | Query                  | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ------ | ---------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/buckets/overview` | GET    | admin / operator | `?period=24h\|7d\|30d` | Returns the canonical `BucketsOverviewResponse` (`{ totals, series }`). Anti-enumeration 404 for any non-admin tier. Emits `bucket.overview.queried` audit event on success (severity: `info`). The interval (`1h` for 24h preset, `1d` for 7d/30d) is server-derived from the preset — no separate `?bucket=` knob (ADR-012 D5). The audit emit's `resource.type` is `bucket` (singular, matching the list endpoint), so cross-endpoint audit-log filtering by resource works uniformly. |

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                              | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-BUCKETS-OVERVIEW-001          | `admin` role receives 200 with the canonical overview shape                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-BUCKETS-OVERVIEW-002          | `operator` role receives 200 with the same canonical shape                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-BUCKETS-OVERVIEW-004          | Unauthenticated and `member`-role callers receive 404 (not 401/403) per anti-enumeration                                                                                                                                                                                                                               | ✅     |
| ADMIN-BUCKETS-OVERVIEW-005          | `?period=24h` (default) returns `series.interval === '1h'` with exactly 24 points                                                                                                                                                                                                                                      | ✅     |
| ADMIN-BUCKETS-OVERVIEW-006          | `?period=7d` returns `series.interval === '1d'` with exactly 7 points; `?period=30d` returns `series.interval === '1d'` with exactly 30 points                                                                                                                                                                         | ✅     |
| ADMIN-BUCKETS-OVERVIEW-007          | `totals.by_provider.{s3,local,bytea}` sum to `totals.buckets` exactly (the breakdown partitions the live-bucket count without overlap)                                                                                                                                                                                 | ✅     |
| ADMIN-BUCKETS-OVERVIEW-008          | Successful call emits `bucket.overview.queried` with `resource.type === 'bucket'` and the caller's actor block                                                                                                                                                                                                         | ✅     |
| ADMIN-BUCKETS-OVERVIEW-009          | `series.points[].uploads` / `.bytes` report the real per-interval stored-file count and byte sum; the window sum equals the right-edge point and equals `totals.files` / `totals.totalBytes`                                                                                                                           | ✅     |
| ADMIN-BUCKETS-OVERVIEW-010          | Each `series.points[].timestamp` is the bucket's **START** edge, as the response schema states: the final bucket still contains "now"                                                                                                                                                                                  | ✅     |
| ADMIN-BUCKETS-OVERVIEW-011          | `totals.buckets` counts the built-in `system` bucket plus the buckets declared in `app.buckets`; `totals.files` / `totalBytes` stay the GLOBAL figures, never multiplied by the bucket count                                                                                                                           | ✅     |
| ADMIN-BUCKETS-OVERVIEW-012          | On a host that sets no storage variable, the overview still counts the built-in bucket (`buckets: 1`), held by the database default backend; a fresh install reports zero files, zero bytes and a full-length all-zero series. No host reaches zero buckets: an unknown `STORAGE_PROVIDER` stops the server at startup | ✅     |
| ADMIN-BUCKETS-OVERVIEW-REGRESSION   | Operator workflow: signs in, queries `/api/admin/buckets/overview?period=7d`, sees the 7-point series carrying the uploaded file with START-edge labels, and finds their `bucket.overview.queried` audit entry                                                                                                         | ✅     |
| ADMIN-BUCKETS-OVERVIEW-013          | `totals.files` / `totals.totalBytes` count the stored files the storage catalog records and their bytes (the corpus the series sums), so an object written to the store by something other than the app (a deploy bundle) is not counted, and the totals still equal the series sums                                   | ✅     |
| ADMIN-BUCKETS-OVERVIEW-REGRESSION-2 | An operator reads totals that describe the files the app stored, however large the store                                                                                                                                                                                                                               | ✅     |

**The totals are counted, never listed (unit level).** They come from one count-and-sum read of the storage catalog, on every provider: listing every key in the store has no bound on the S3 and database providers. A unit test of the overview totals, against a storage service whose `list` fails the test when called, returns the catalog's count and byte sum.

### E2E spec ID → file mapping

| Spec ID range                                                                       | Spec file                              |
| ----------------------------------------------------------------------------------- | -------------------------------------- |
| ADMIN-BUCKETS-OVERVIEW-001 .. ADMIN-BUCKETS-OVERVIEW-013 + REGRESSION, REGRESSION-2 | `specs/admin/buckets/overview.spec.ts` |

### Implementation References

- **API Schema (overview)**: `src/domain/models/api/admin/buckets/overview.ts`
- **API Shared (period preset)**: `src/domain/models/api/admin/envelope/period-preset.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`bucket.overview.queried`)
- **E2E Spec**: `specs/admin/buckets/overview.spec.ts`

---

## What the figures mean

### `series` counts the stored files, from the storage catalog

The source is `system.file_storage_metadata`: `size` and `created_at` per file, written by every provider (`s3` / `local` / `bytea`) on every upload path. It is the source the file browser (`GET /api/admin/buckets/:bucketName/files`) reads. The audit log is not a source: its upload entries carry no byte size, and a public upload (`POST /api/buckets/:name/files`) writes none.

The totals read the same catalog, so the window sum equals `totals.files` / `totals.totalBytes` when every file was created inside the window (`-009`, `-013`).

Catalog rows are **hard-deleted** with the file, so a point counts files created in its interval **that are still stored**. Deleting a file lowers the bucket it was uploaded into. A true upload ledger would need an event source that outlives the file; Sovrium keeps none.

### A point is labelled by its START edge

The bucket covers `[timestamp, timestamp + interval)`, so the last point contains "now" (`-010`). The two candidate conventions are a full interval apart, so the spec discriminates them with a half-interval tolerance.

### `totals.buckets` counts buckets, not storage backends

`app.buckets` is what an upload resolves its bucket from and what the Files sidebar lists, so the overview counts the same set (`-011`). `by_provider` partitions it exactly: declared buckets live inside the one storage backend the environment names. `totals.files` / `totalBytes` stay the instance-wide figures, never multiplied by the bucket count.

### Storage is never off by omission

| `STORAGE_PROVIDER` | `DATABASE_URL`   | Result  |
| ------------------ | ---------------- | ------- |
| unset or empty     | unset (SQLite)   | `local` |
| unset or empty     | set (PostgreSQL) | `bytea` |

An unknown value stops the server at startup, so no host reaches zero buckets (`-012`).

---

## Out of scope

- **Bucket list endpoint** — `US-ADMIN-BUCKETS-LIST` (sibling).
- **Bucket lifecycle policies** (TTL-based deletion of old uploads).

---

## Implementation Notes

- **Per-provider sum invariant**: ADMIN-BUCKETS-OVERVIEW-007 asserts `by_provider.{s3,local,bytea}` sum to `totals.buckets`: every live bucket has exactly one provider, and the partition is total.
- **Both engines**: the `series` aggregation groups `system.file_storage_metadata.created_at` — PostgreSQL uses `date_trunc`, SQLite an equivalent `strftime` expression.
