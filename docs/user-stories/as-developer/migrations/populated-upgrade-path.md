# Populated Upgrade Path

> **Feature Area**: Migrations - Data Compatibility Across Releases
> **Schema**: `src/infrastructure/database/storage-bucket-backfill.ts`
> **E2E Specs**: `specs/migrations/populated-upgrade-path.spec.ts`

---

## Overview

An upgrade tested against an **empty** database proves DDL ordering: the statements apply, in
the right order, without re-running one that already ran. It proves nothing about an operator's
**rows**.

A migration is safe on a fresh install by construction: there is nothing there to be
incompatible with. It is unsafe on a production database for reasons that only exist
because data exists — a value the new constraint rejects, a column added with no
backfill, an object whose owner the new shape demands and the old shape never recorded.

This story covers the boot half of that promise. The migrator-only half — the same
populated baselines driven through `runMigrations` directly, on **both** dialects — lives
in `migrate-upgrade-path.test.ts`.

---

## US-MIGRATIONS-POPULATED-UPGRADE-PATH: An operator upgrade over a database that holds real rows preserves and repairs them

**As a** self-hosted operator with production data,
**I want to** replace the Sovrium binary and restart over my existing database,
**so that** my users, accounts and stored files come through the upgrade intact — and when
they cannot, the boot refuses before it changes anything and tells me which rows to fix.

### What only a populated database shows

Six shapes break real upgrades and are unobservable on an empty database. The split between
this story and its unit sibling is by **who can answer**:

| Shape                                                                    | Covered where       | Why there                                                                     |
| ------------------------------------------------------------------------ | ------------------- | ----------------------------------------------------------------------------- |
| A widening `ALTER` must preserve a pre-existing row's payload            | unit, both dialects | Storage types diverge (`text[]` vs JSON-in-`text`); needs dialect-level reads |
| `DEFAULT … NOT NULL` added over populated rows lands at its default      | unit, both dialects | Pure migrator behaviour; no boot involved                                     |
| A UNIQUE index over an unbackfilled column tolerates N NULLs             | unit, both dialects | Pure migrator behaviour                                                       |
| The backfill reaches **every** row, not a page                           | unit, both dialects | Needs volume; cheap without a server                                          |
| A repair the migrator deliberately does **not** do runs at boot          | **this story**      | Needs the app CONFIG, which a static `migration.sql` file does not have       |
| A refusal survives as far as the boot and still names the offending rows | **this story**      | `web: bin/sovrium start` makes migrating and booting the same action          |

### How It Should Work

- An upgrade boot over a populated database MUST NOT lose a row. Every `auth.user` and
  `auth.account` present before the boot is present after it.
- Every account MUST come out carrying the identity the new schema requires. `crazy_beyonder` adds
  `auth.account.issuer` and backfills it; a row left NULL, or given the wrong issuer, is
  **invisible to credential lookups** — the person it belongs to cannot sign in, and
  nothing errors. NULLs never collide, so the UNIQUE index does not catch it either.
- The boot MUST attribute every stored object whose owning bucket the config can still
  name. `perpetual_karma` adds `system.file_storage_metadata.bucket` with **no backfill** — attribution
  needs to know which bucket a column declares, and a static `.sql` file cannot know that.
  Recovery is therefore a boot step (`runDeferredStartupMaintenance` →
  `runStorageBucketBackfill`), and skipping it leaves every pre-existing attachment and
  avatar permanently unreadable while the app looks healthy: reads and deletes fail
  **closed** on an object with no known owner.
- The boot MUST NOT invent an owner for an object it cannot resolve. An orphan, or an
  object written to the store out of band, stays unattributed. The bucket name selects the
  permission row that gates the download, so guessing one is a permission decision, not a
  convenience.
- When the database holds rows the new schema rejects, the boot MUST refuse **before any
  DDL**, naming the offending rows, and leave the database exactly as it found it. That is
  what makes the situation recoverable: the operator removes one row and restarts. A
  refusal after partial DDL leaves a half-migrated database and no way back.
- The refusal MUST NOT de-duplicate on the operator's behalf. Deleting one of two colliding
  identities revokes a live login or integration; the operator chooses which.

### Dialect Coverage

**These specs are Postgres only.**
`seedReleasedBaseline` provisions a database on the E2E Postgres container and applies the
`pg` fixture tree; there is no SQLite equivalent. The SQLite lane for populated upgrades is
`migrate-upgrade-path.test.ts`, which always runs it — the same shapes, driven through
`runMigrations` rather than through a boot.

### Never Regenerate the Fixtures

The seeded baseline is a byte-verbatim copy of the v0.22.2 tag, in the layout that tag
shipped: flat `<NNNN>_<label>.sql` files under a `meta/_journal.json`. Drizzle v1 decides
what to apply by migration **name** — the folder name of each `<14 digits>_<label>/` — and
never re-reads the hash it stored, so a migration's name and the sha256 of its SQL are the
property under test.

Leaving the fixture in the pre-v1 layout is deliberate and load-bearing. It is what makes
the boot under test perform the one-time bookkeeping upgrade every existing install performs
exactly once: adding `name` and `applied_at` to `__drizzle_migrations` and back-filling every
legacy row (matching its millisecond `created_at`, truncated to seconds, against the folder
timestamp, and falling back to the hash). A converted fixture would already carry those
columns, the upgrade would return immediately, and every spec here would stay green while
proving nothing about the population that actually upgrades.

So never regenerate a fixture with `drizzle-kit generate` and never convert one with
`drizzle-kit up`. Rows go in at runtime through `seedBaselineRows`, never by editing a
fixture.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                   | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-POPULATED-UPGRADE-001 | An operator's existing users and accounts survive the upgrade boot, each carrying the issuer the new schema requires and none left NULL                                     | ✅     |
| MIGRATION-POPULATED-UPGRADE-002 | The boot attributes a stored object the config can still name to its bucket, and leaves an unreferenced one unattributed                                                    | ✅     |
| MIGRATION-POPULATED-UPGRADE-003 | A database holding rows the new schema rejects refuses the boot, names the offending rows, and is left byte-for-byte untouched                                              | ✅     |
| MIGRATION-POPULATED-UPGRADE-004 | An AI client connection given before connections had a read-only choice still reads and changes after the upgrade boot, its consent recorded as such rather than left empty | ✅     |

### Implementation References

- Boot-time object attribution the migrator cannot do: `src/infrastructure/database/storage-bucket-backfill.ts` (`runStorageBucketBackfill`, `recoverAvatars`, `attribute`)
- Where the boot runs it, after the listener binds and before readiness is announced: `src/infrastructure/server/server.ts` (`runDeferredStartupMaintenance`)
- The issued-avatar URL the recovery reads a key out of: `src/domain/models/app/auth/avatar-url.ts` (`buildIssuedAvatarUrl`, `avatarStorageKeyFromUrl`, `AVATAR_BUCKET_NAME`)
- Pre-flight refusal, run before any migration DDL: `src/infrastructure/database/drizzle/migrate.ts` (`postgresPreflight`, `guardAccountIdentity`, `guardOauthClientIdentity`)
- The migration that adds `auth.account.issuer` and backfills it: `drizzle/20260826115558_crazy_beyonder/migration.sql`
- The migration that adds `file_storage_metadata.bucket` with no backfill: `drizzle/20260830063526_perpetual_karma/migration.sql`
- Populated-baseline seeding helper and its collision fixtures: `specs/helpers/released-baseline.ts` (`seedBaselineRows`, `DUPLICATE_ACCOUNT_IDENTITY_ROWS`)
- Frozen released baseline: `src/infrastructure/database/drizzle/__fixtures__/v0.22.2/pg` — never regenerate, and never convert to the v1 folder layout
- The migration that adds `auth.oauth_consent.access` and must backfill every existing consent to `full` (an empty value reads read only): `drizzle/20261204145534_oauth_consent_access/migration.sql`, and its SQLite twin `drizzle/sqlite/20261204145537_oauth_consent_access/migration.sql`
- The dual-dialect migrator-only half of this promise: `src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts`

### Related

- `US-MIGRATIONS-BOOT-MIGRATION-ORDERING` (DEC-099) — the same boot, over an EMPTY previous-release database. That story asks whether the migration phase is reached at all; this one asks what happens to the data once it is.
- `US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY` (DEC-063) — re-running DDL over an existing database is safe.
- `US-CLI-MIGRATE-COMMAND` (DEC-100) — `sovrium migrate --check` runs the same pre-flight without booting. This story covers the refusal on the `start` path, which is the only entry a Procfile has.
- `US-MIGRATIONS-ATTACHMENT-URL-BUCKET-BACKFILL` (DEC-073) — repairs a stale `url` INSIDE a stored attachment cell. It runs immediately before this story's attribution pass, and in that order deliberately: attributing first would bind objects to the stale bucket.

---

## Regression Tests

| Spec ID                                  | Workflow                                                                                                                           | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `MIGRATION-POPULATED-UPGRADE-REGRESSION` | Operator upgrades over a populated previous-release database: blocked rows refuse cleanly, then real rows survive and re-attribute | `[ ]`  |

---

## Coverage Summary

| User Story                           | Title                                                                               | Spec Count           | Status   |
| ------------------------------------ | ----------------------------------------------------------------------------------- | -------------------- | -------- |
| US-MIGRATIONS-POPULATED-UPGRADE-PATH | An operator upgrade over a database that holds real rows preserves and repairs them | 4                    | Complete |
| **Total**                            |                                                                                     | **4 + 1 regression** |          |
