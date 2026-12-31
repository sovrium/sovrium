# Attachment URL Bucket Backfill

> **Feature Area**: Migrations - Boot-Time Data Repair
> **Schema**: `src/domain/models/app/buckets/field-bucket.ts`
> **E2E Specs**: `specs/migrations/attachment-url-bucket-backfill.spec.ts`

---

## Overview

`single-attachment` columns declaring `storeMetadata: true` do not store a bare storage key —
they store a metadata object, and that object carries a **persisted** `url`. The `url` names the
bucket the column declares. Two halves hold that: the write path binds the URL to the declared
bucket, and a boot-time step repairs a stored `url` that names another one.

---

## US-MIGRATIONS-ATTACHMENT-URL-BUCKET-BACKFILL: Stored attachment URLs are repaired to name the column's declared bucket

**As a** self-hosted operator who declared `bucket:` on a `storeMetadata` attachment column,
**I want to** have the URLs already persisted in my rows corrected to name that bucket when I
upgrade,
**so that** my stored data never contradicts my own configuration.

### Why the repair is a boot step

A `drizzle/**.sql` file is static and can only name `auth.*` / `system.*` tables; user tables come
from each self-hoster's own config and are created after the baked migrations run. The repair is
therefore a **post-schema, boot-time step**, sitting in `runDatabaseStartup` with the other
best-effort post-schema steps: a transient database hiccup during the repair never takes the app
offline; the row stays as it is and the next boot tries again.

It runs **outside** `executeMigrationSteps`, which a matching checksum of `app.tables` skips: an
operator who upgrades the binary without editing the config is repaired too.
`MIGRATION-ATTACHMENT-URL-BACKFILL-001` boots the **same config twice** for that reason.

### How It Should Work

**Write path.** `enrichAttachmentMetadata` resolves through the shared domain helper of
DEC-071 — `resolveFieldBucket(ctx.app, ctx.tableName, f.name) ?? 'default'` — rather than
re-deriving the binding. The fallback stays `'default'`, matching the read path and _not_
`buckets[0].name`, which no writer or reader of a column's file uses (see `resolveFieldBucket`'s
own doc comment).

**Repair step.** For every `single-attachment` column that declares `storeMetadata: true` and
a `bucket` other than `default`:

- Target the **physical** relation. A lookup/rollup/count-bearing table is a VIEW; its rows
  live in `<name>_base`. The canonical two-liner is `schema-initializer.ts:263-266` —
  `sanitizeTableName`, then `getBaseTableName` when `shouldUseView(table)`.
- `field.name` **is** the column name; there is no mapper. `shouldCreateDatabaseColumn`
  filters out virtual/computed fields.
- The row identity is `table.primaryKey?.field ?? 'id'` — not every table keys on `id`.
- **Select, mutate in TypeScript, update.** The
  cross-dialect pattern is to read the column, parse it in TypeScript, and write
  it back with `bindJsonb` (`sql-utils.ts`), which binds the JSON as a parameter and
  already branches on `isSqliteRuntime()`.
- **Idempotent via a `WHERE` predicate** on the wrong-URL shape, so a second boot is a no-op
  and an install with nothing to repair pays one indexed scan, not a full rewrite.
- **Rewrite only the `default` bucket segment**, and only when the `url` actually starts with
  `/api/buckets/default/files/`. An unanchored `replace('default', …)` corrupts a file whose
  _name_ contains the token — `<uuid>-default-avatar.png` is a legal key.
  `MIGRATION-ATTACHMENT-URL-BACKFILL-002` is that guard.
- **Leave every other property alone.** `filename`, `mimeType` and `size` are the operator's
  data; the repair touches `url` and nothing else.

**Dialect note.** The column is `JSONB` under Postgres (`sql-type-mappings.ts:238-244`) and
JSON-in-TEXT under SQLite (SQLite has no `jsonb`; the declared type falls to NUMERIC affinity
and the value is stored verbatim as text). The read-back therefore yields a parsed object on
Postgres and a raw string on SQLite — the same divergence
`normalizeSchemaColumn` already documents for the schema-checksum column. Both `@spec` and
`@regression` tests here are dialect-parameterized via `eachDialect` (the
`formula-rollup.spec.ts` precedent) because the repair's whole mechanism is
dialect-divergent — a Postgres-only proof would leave the more fragile half untested.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                         | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-ATTACHMENT-URL-BACKFILL-001 | A row carrying a `default`-bound stored `url` is repaired to the column's declared bucket on the next boot, with the config **unchanged** (so the schema-checksum fast-path skips the migration path entirely)    | ✅     |
| MIGRATION-ATTACHMENT-URL-BACKFILL-002 | The repair is idempotent and anchored: a further boot leaves the repaired row byte-identical, and a correctly-bound row whose **filename** contains the literal token `default` is never rewritten                | ✅     |
| MIGRATION-ATTACHMENT-URL-BACKFILL-003 | A column that declares **no** `bucket` is rebound from the retired `default` bucket to the built-in `system` bucket, even when the app declares a bucket. The fallback is the built-in bucket, never `buckets[0]` | ✅     |
| MIGRATION-ATTACHMENT-URL-BACKFILL-004 | Rows of a lookup-bearing (VIEW-backed) table are repaired too: the repair reaches `<name>_base`, not only plain tables                                                                                            | ✅     |
| MIGRATION-ATTACHMENT-URL-BACKFILL-005 | On restart, every stored object whose recorded bucket is the retired `default` is re-attributed to `system`; objects recorded under any other bucket are left untouched                                           | ✅     |

The write-path half is `APP-TABLES-ATTACHMENT-UPLOAD-009` in
[attachment-upload-integration.md](../tables/field-types/attachment/attachment-upload-integration.md).

### The `default` bucket name

The implicit bucket is the built-in `system` bucket, and `/api/buckets/default/...` answers
404 unless an app declares a bucket by that name. Stored data that names `default` is
brought onto `system` by the same boot-time repair:

- an attachment column that declares **no** `bucket` holds URLs naming `default` —
  they are rebound to `system` (`-003`);
- the storage catalogue records `default` as the owning bucket of every object
  uploaded through it, and reads and deletes compare that record with the bucket
  the URL names — those records are re-attributed to `system` (`-005`).

`-005` is written as a RESTART check (seed after a first boot, assert after the
second) on purpose. A one-shot `drizzle/` migration runs once, at the first boot,
before any row a test could seed, so it would pass a first boot and never be
exercised again; the repair belongs with the other idempotent boot-time repairs
(this story's and the storage-bucket backfill's), which run on every start and
whose effect a restart can observe. A `drizzle/` migration doing the same `UPDATE`
is harmless beside it, but not sufficient on its own for this criterion.

### Implementation References

- Write path: `src/application/use-cases/tables/field-rules.ts` (`enrichAttachmentMetadata`)
- Shared resolver: `src/domain/models/app/buckets/field-bucket.ts` (`resolveFieldBucket`)
- Best-effort startup chain: `src/infrastructure/server/server.ts` (`runDatabaseStartup`)
- Same best-effort discipline (`try`/`catch` + `logError`, `Promise<void>`): `src/infrastructure/auth/better-auth/org-team-seeder.ts` (`runOrgTeamSeeding`)
- Checksum fast-path the repair must sit OUTSIDE of: `src/infrastructure/database/schema/schema-initializer.ts` (`checkShouldSkipMigration`) + `src/infrastructure/database/schema/migration-audit-trail.ts` (`createSchemaSnapshot` — snapshots `app.tables` only)
- View-backed physical-name resolution: `src/infrastructure/database/schema/schema-initializer.ts`; `src/infrastructure/database/lookup/lookup-view-generators.ts` (`shouldUseView`, `getBaseTableName`)
- Cross-dialect JSON write: `src/infrastructure/database/sql/sql-utils.ts` (`bindJsonb`)
- Column-bearing field filter: `src/infrastructure/database/sql/sql-field-predicates.ts` (`shouldCreateDatabaseColumn`)
- Attachment column type mapping (JSONB only under `storeMetadata: true`): `src/infrastructure/database/sql/sql-type-mappings.ts`
- Contract decision: `docs/user-stories/decisions.md` — DEC-073

### Related

- **DEC-071** — the read side resolves the bucket through `resolveFieldBucket`; an object with no string `key` is left untouched, so the stored `url` is echoed to the API verbatim.
- **`APP-TABLES-ATTACHMENT-UPLOAD-008`** asserts `filename` / `mimeType` / `size` / `url` on the same shape.
- **`MIGRATION-UPGRADE-PATH-001/002`** — the sibling story for the _schema_ half of upgrade safety (this one is the _data_ half).
- Cascade delete is unaffected: `extractAttachmentKey` (`record-delete-handlers.ts`) recovers the key with `url.split('/').at(-1)` — the last segment — so it is bucket-segment-agnostic by construction.

---

## Regression Tests

| Spec ID                                        | Workflow                                                                                                    | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| `MIGRATION-ATTACHMENT-URL-BACKFILL-REGRESSION` | Operator upgrades over a live database and every stale attachment URL is repaired, once, without collateral | `[ ]`  |

---

## Coverage Summary

| User Story                                   | Title                                                                    | Spec Count           | Status   |
| -------------------------------------------- | ------------------------------------------------------------------------ | -------------------- | -------- |
| US-MIGRATIONS-ATTACHMENT-URL-BUCKET-BACKFILL | Stored attachment URLs are repaired to name the column's declared bucket | 4                    | Complete |
| **Total**                                    |                                                                          | **4 + 1 regression** |          |
