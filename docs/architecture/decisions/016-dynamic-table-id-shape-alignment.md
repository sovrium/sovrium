# ADR 016: Dynamic-Table Id Shape Alignment Across Dialects

**Status**: Accepted
**Date**: 2026-05-24
**Decision Makers**: Architecture Review
**Related**: [Drizzle ORM and the two database engines](../../infrastructure/database/drizzle.md), [Runtime SQL Migrations (ADR-003)](./003-runtime-sql-migrations.md), [Pre-Launch Security Checklist (S1 anti-enumeration)](../patterns/pre-launch-security-checklist.md)

---

## Context

Sovrium ships two database backends: PostgreSQL (production, opt-in via `DATABASE_URL`) and SQLite (zero-config default for the All-in-One binary). The dynamic table layer — the runtime DDL generator that creates per-app record tables from the schema author's config — must produce schemas that behave identically on both dialects for the same input. Until this ADR, it did not: the **default `id` column shape diverged across dialects** in a way that blocked cross-dialect test parameterization and made the SQLite path internally inconsistent.

### Pre-ADR state (the divergence)

For a table that declares no explicit `primaryKeyType` (the common case), the dynamic-table DDL generator emitted:

| Dialect    | Generated `id` column                                   | Auto-populated on INSERT? |
| ---------- | ------------------------------------------------------- | ------------------------- |
| PostgreSQL | `id SERIAL NOT NULL PRIMARY KEY` (integer 1, 2, 3, ...) | Yes (SERIAL sequence)     |
| SQLite     | `id TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))` | Yes (32-char hex string)  |

The SQLite branch chose TEXT-hex because of a real technical obstacle documented inline in `column-generators.ts`: SQLite only auto-increments an **inline** `INTEGER PRIMARY KEY` column, and the dynamic-table DDL declared the primary key via a separate `PRIMARY KEY (id)` table-level constraint — under which a bare `INTEGER` column would not auto-generate values. To make `INSERT … (no id)` succeed on SQLite, the generator fell back to a TEXT default.

### The downstream inconsistency this created

The id-shape divergence collided with a second, immovable schema fact: **relationship FK columns are typed `INTEGER` on both dialects** (`sql-type-mappings.ts` maps `relationship → INTEGER`). On Postgres this is consistent — both the parent `id` and the child FK are `INTEGER`. On SQLite the parent `id` was TEXT but the child FK was INTEGER, so any cross-table relationship with the default id shape was internally type-mismatched. A deployment on Postgres never sees it, but the schema-generator was producing structurally broken DDL for SQLite users any time a `relationship` field referenced a default-id table.

### The test-suite consequence

The full `@spec` and `@regression` test bodies for `tables/relationships`, `tables/lookup`, `tables/rollup`, and `tables/count` — 4 `@regression` workflows plus ~49 `@spec` tests — encode the Postgres SERIAL semantics directly into assertions: `INSERT INTO projects …` (no id), then `WHERE id = 1`, `WHERE project_id = 2`, etc. The `reciprocalField` rollup/count fix was first Postgres-only because there was no path to run those `@regression` workflows on SQLite — the test bodies presumed integer SERIAL ids that the SQLite branch did not produce.

### Existing related convention in the codebase

System tables (Sovrium-managed, not user-defined) already use a third id shape — TEXT UUIDs — uniformly across both dialects (`automation_definitions`, `activity_log`, `connection`, `webhook`, `storage`, Better Auth user/session/account tables: all use `gen_random_uuid()` on Postgres and `crypto.randomUUID()` on SQLite). The exceptions are `migration_history` / `migration_log` (internal audit), which use SERIAL on Postgres and `integer({ autoIncrement: true })` on SQLite — proving that the inline-INTEGER-PK pattern works on SQLite when used.

### The schema-author opt-out is preserved

Tables can already opt into TEXT UUID ids via `primaryKeyType: 'uuid' | 'text'` on their schema definition. That path is untouched by this ADR; the only change is to the default (omitted-`primaryKeyType`) case.

---

## Decision

**Align the default dynamic-table `id` column on SQLite to `INTEGER PRIMARY KEY AUTOINCREMENT` (inline declaration), matching the existing PostgreSQL `SERIAL` semantics. Preserve all existing `primaryKeyType: 'uuid' | 'text'` opt-ins on both dialects.**

### 1. Default id shape is INTEGER on both dialects

When a table declares no `primaryKeyType` (or declares the default `serial` / `bigserial`), the generator produces:

| Dialect    | Generated `id` column                            |
| ---------- | ------------------------------------------------ |
| PostgreSQL | `id SERIAL NOT NULL PRIMARY KEY` (unchanged)     |
| SQLite     | `id INTEGER PRIMARY KEY AUTOINCREMENT` (changed) |

The SQLite branch emits the PK constraint **inline on the id column** (not as a separate table-level `PRIMARY KEY (id)` constraint) so that the AUTOINCREMENT contract holds. The separate constraint is suppressed when the inline form is used, by `generatePrimaryKeyConstraintIfNeeded` recognising the inline path.

### 2. `primaryKeyType: 'uuid' | 'text'` remains TEXT/UUID on both dialects

Schema authors who explicitly request opaque string ids continue to get them:

| `primaryKeyType` | PostgreSQL                                                     | SQLite                                                              |
| ---------------- | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| `'uuid'`         | `id UUID NOT NULL DEFAULT gen_random_uuid()` (unchanged)       | `id TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))` (unchanged) |
| `'text'`         | `id TEXT NOT NULL DEFAULT gen_random_uuid()::text` (unchanged) | `id TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))` (unchanged) |
| `'bigserial'`    | `id BIGSERIAL NOT NULL PRIMARY KEY` (unchanged)                | `id INTEGER PRIMARY KEY AUTOINCREMENT` (changed, was TEXT-hex)      |

This ADR changes ONLY the default-serial path on SQLite. Apps that already use `primaryKeyType: 'uuid'` are unaffected.

### 3. Schema-author opt-out into UUIDs is the recommended pre-launch-security posture

Per `pre-launch-security-checklist.md` (S1 anti-enumeration), schema authors who store sensitive resources (records visible to multiple tenants, user-discoverable URLs, public IDs) SHOULD declare `primaryKeyType: 'uuid'` and rely on opaque ids rather than monotonic integers. The default INTEGER shape is the right cost-of-entry default for low-stakes internal tables; the opt-in is the right answer when enumeration matters. Sovrium's anti-enumeration defence at the API layer (404-not-403 for unauthorized access) is unchanged and continues to apply regardless of id shape.

### 4. Migration story for existing installs

- **PostgreSQL deployments**: no change. Existing dynamic tables continue to use SERIAL ids; this ADR codifies the status quo on Postgres.
- **SQLite deployments**: existing dynamic tables created with the old TEXT-hex id default need re-creation. Sovrium's SQLite mode is in the zero-config-default phase, and its ALTER-path schema evolution is deferred ([ADR-003](./003-runtime-sql-migrations.md), "Known limitation"); dynamic-table recreation on schema-version bump is the existing migration model. No manual operator action is required beyond bumping the schema version that triggers a table rebuild. The breaking-change note is included in the release commit body.

### 5. Test-suite consequence (Phase 4 follow-up)

Once aligned, the 4 `@regression` workflows in `specs/tables/{relationships,lookup,rollup,count}.spec.ts` and the ~49 `@spec` tests they cover become cross-dialect parameterizable via a reintroduced `eachDialect(title, build)` helper. Phase 3 of the supporting work audits the broader DB-driven suite (records-api, auth, file-storage, search-index, automations, oauth-server) and classifies which specs are parameterizable, Postgres-only, SQLite-only, or otherwise blocked.

---

## Rationale

### 1. Aligns to the shape the rest of the schema already assumes

`relationship: 'INTEGER'` in `sql-type-mappings.ts` is the immovable constraint. The FK side cannot be changed to TEXT without rewriting the entire relationship/lookup/rollup/count code path, and it has not been changed because Postgres SERIAL works. The id side must therefore also be INTEGER to be type-consistent. Option A is the smaller change.

### 2. Zero spec churn — preserves 117 hardcoded integer-id assertions

`specs/tables/relationships.spec.ts` alone contains 117 assertions of the form `WHERE id = 1`, `project_id = 2`, etc. across 1024 lines. Multiplied across ~80-100 DB-driven specs in the broader suite, the alternative (rewriting every assertion to capture-and-reuse the inserted id) is high-friction work that produces no behavioral coverage gain. Option A leaves these assertions translating 1:1 across dialects.

### 3. Does not break existing production deployments

An app running on PostgreSQL with default-id tables has automations, page URL bindings, FK joins, and external integrations that all assume integer ids in those columns. Option B (Postgres → TEXT UUID) would require data migration of every dynamic table plus a coordinated rewrite of each app's config — a destructive change to a running app.

### 4. The schema-author opt-in (`primaryKeyType: 'uuid'`) is the right place for the security choice

Sovrium's design philosophy is "configuration declares intent": the schema says what the app is, an environment variable tunes the instance ([ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) D3). Whether a table needs opaque ids is a per-entity business decision, not a platform-wide default. Apps with sensitive resources opt in; apps without don't pay the readability cost of UUIDs in URLs. This ADR makes that opt-in the recommended posture for sensitive data without forcing it on every dynamic table.

### 5. Solvable technical obstacle, not a SQLite limitation

The pre-ADR code comment claimed SQLite "cannot auto-generate" an INTEGER column under a separate `PRIMARY KEY (id)` constraint. That is correct as stated, but the fix is trivial: emit the PK constraint **inline** on the id column. The existing `generateSerialColumn` in `sql-column-generators.ts` already proves this works (`INTEGER PRIMARY KEY AUTOINCREMENT`), and the `migration_history` / `migration_log` system tables already use this pattern in production. The dynamic-table path simply needs to mirror it.

---

## Consequences

### Positive Consequences

- **Cross-dialect parameterization unblocked**: the 4 `@regression` workflows for relationships/lookup/rollup/count can be wrapped with `eachDialect` and run on both dialects with zero body changes.
- **SQLite schema is internally consistent**: parent `id` and child `relationship` FK columns are both INTEGER, matching Postgres.
- **Anti-enumeration posture is explicit and opt-in**: schema authors who need opaque ids declare `primaryKeyType: 'uuid'`; pre-launch-security checklist S1 documents this as the recommended pattern for sensitive tables.
- **No production breaking change**: Postgres dynamic tables (the only currently-deployed production path) are unaffected.
- **Test maintenance burden does not grow**: existing assertions translate 1:1; new specs do not need a special id-handling pattern.

### Negative Consequences

- **Existing SQLite databases need dynamic-table recreation**: any SQLite install with old TEXT-hex-id dynamic tables must drop and recreate those tables. Mitigated by Sovrium SQLite mode being in the zero-config-default phase with ALTER-path schema evolution deferred ([ADR-003](./003-runtime-sql-migrations.md)); the existing schema-version-bump-triggers-rebuild model handles this transparently.
- **Default ids are guessable monotonic integers**: this is the existing Postgres behavior, but it now applies to SQLite too. Mitigated by S1 anti-enumeration via 404-not-403 (unchanged) and by the documented `primaryKeyType: 'uuid'` opt-in for sensitive tables.
- **`SQLITE_UUID_DEFAULT` constant in `column-generators.ts` remains in use only for explicit `primaryKeyType: 'uuid' | 'text'`**: the TEXT-hex fallback for the default case is removed, simplifying the code path.

### Configuration Changes

- `src/infrastructure/database/table-operations/column-generators.ts`: `generateIdColumn` emits `INTEGER PRIMARY KEY AUTOINCREMENT` inline for SQLite default-serial / bigserial; explicit `'uuid'` / `'text'` opt-ins still produce TEXT.
- `generatePrimaryKeyConstraintIfNeeded` (same file): suppresses the separate `PRIMARY KEY (id)` constraint when the SQLite default-serial inline form was used (the inline form already declared the PK).
- New RED test extension to `src/infrastructure/database/schema/schema-initializer.sqlite.smoke.test.ts`: asserts that the generated SQLite `tasks` table reports `id` as `INTEGER PRIMARY KEY` via `pragma_table_info`, not TEXT.
- New `specs/fixtures/dialect-parameterize.ts` `eachDialect(title, build)` helper (re-introduced) wraps the 4 `@regression` workflows in `specs/tables/{relationships,lookup,rollup,count}.spec.ts`.
- New `docs/architecture/testing-strategy/sqlite-parameterization-coverage.md` audit document classifies the broader DB-driven suite.
- Pre-launch security checklist (`docs/architecture/patterns/pre-launch-security-checklist.md`) gains a `primaryKeyType: 'uuid'` recommendation under S1 for sensitive tables.

---

## Alternatives Considered

### Alternative B: Align PostgreSQL to TEXT UUID (`primaryKeyType: 'uuid'` becomes the default everywhere)

**Approach**: Change the Postgres default dynamic-table id from `SERIAL` to `TEXT DEFAULT gen_random_uuid()::text`. Make `relationship: 'TEXT'` in `sql-type-mappings.ts`. Rewrite all 117+ integer-id assertions in the spec suite to capture-and-reuse the inserted id.

**Rejected Because**:

- **Breaks existing production deployments**: existing dynamic tables on Postgres have integer ids in FK columns, in URL bindings, in automation queries, and in external integration code. Migrating those is a destructive change to a real user's running app, not a developer-stage cleanup.
- **High spec-rewrite cost**: ~80-100 DB-driven specs and ~49 relationship/lookup/rollup/count tests need rewriting to capture ids from `INSERT ... RETURNING` instead of asserting `WHERE id = 1`. The behavioral coverage is identical after the rewrite — the work is pure churn.
- **No security benefit over the schema-author opt-in**: the same security posture (opaque ids on sensitive tables) is already achievable today via `primaryKeyType: 'uuid'`. Forcing UUIDs on every table imposes a readability cost on internal tables that don't need them.

### Alternative C: Keep both dialects diverged, abstract id-shape in test assertions

**Approach**: Leave the schemas as-is. Rewrite the 4 `@regression` workflows and ~49 `@spec` tests to capture inserted ids from `INSERT ... RETURNING` responses and use the captured values in subsequent assertions. Reintroduce `eachDialect` only after the rewrite.

**Rejected Because**:

- **Does not fix the underlying schema inconsistency**: parent `id` is TEXT but child FK is INTEGER on SQLite — relationship inserts fail regardless of how the tests are written. Tests would still need to be `[postgres-only]` for any spec touching default-id relationships.
- **Same spec-rewrite cost as Option B with none of its benefits**: every integer-id assertion needs rewriting, but the schema-level mismatch remains.
- **Doesn't address the secondary view-readonly write issue on SQLite**: lookup/rollup/count fields produce VIEW-backed tables, and SQLite VIEWs are read-only — writes route to `*_base`. This is independent of the id-shape decision but is part of the broader cross-dialect parameterization story.

### Alternative D: Make the default id shape globally configurable via env var

**Approach**: New env var `SOVRIUM_DEFAULT_ID_SHAPE = 'serial' | 'uuid'` chosen at boot, applied to every dynamic table. Schema-author opt-ins still take precedence.

**Rejected Because**:

- **Puts an app decision in the environment** ([ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) D3 keeps env vars for operator tuning): id shape is a schema-author concern, not an operator concern. Schema-author opt-in via `primaryKeyType: 'uuid'` already covers the use case.
- **Adds a platform-wide knob no one asked for**: the existing schema-author opt-out is sufficient. A global default switch would create cross-tenant inconsistency (apps deployed to operators with different defaults would behave differently for the same schema), which contradicts the configuration-as-code philosophy.

---

## Review Date

**2026-11-24** (6 months)

### Review Questions

1. Has cross-dialect `@regression` coverage for the 4 relationship/lookup/rollup/count workflows stayed GREEN on both dialects?
2. How many additional specs in the broader DB-driven suite have been parameterized via `eachDialect` since the initial Phase 4 wrap? Has it caused CI runtime to exceed the 31-minute ceiling?
3. Have any schema authors needed to declare `primaryKeyType: 'uuid'` for security reasons? Has the pre-launch-security checklist guidance proved sufficient?
4. Has the SQLite-side `SQLITE_UUID_DEFAULT` constant remained in use only for explicit opt-ins, or has dead-code crept in?
5. Should `primaryKeyType: 'uuid'` become the default for any table category (e.g. tables in `auth.scopeTables`, tables marked `public: true`)?

---

## References

- [Runtime SQL Migrations (ADR-003)](./003-runtime-sql-migrations.md)
- [Pre-Launch Security Checklist (S1 anti-enumeration)](../patterns/pre-launch-security-checklist.md)
- [The Schema Declares the Business, the Engine Owns the Mechanics (ADR-069)](./069-schema-declares-business-engine-owns-mechanics.md) — the schema holds what the app's author decides, an environment variable what the operator tunes; the id shape is the author's
- The Postgres-only choice this ADR supersedes: the 0.8.0 fix that resolves the foreign-key column of a rollup or a count through `reciprocalField` (this ADR's Phase 4 follow-up will parameterize it cross-dialect)
- `src/infrastructure/database/table-operations/column-generators.ts` — `generateIdColumn`, `needsAutomaticIdColumn`, `generatePrimaryKeyConstraintIfNeeded` (the touchpoints)
- `src/infrastructure/database/sql/sql-column-generators.ts` — `generateSerialColumn` (existing precedent for inline `INTEGER PRIMARY KEY AUTOINCREMENT`)
- `src/infrastructure/database/sql/sql-type-mappings.ts` — `relationship: 'INTEGER'` (the immovable schema fact)
- `src/infrastructure/database/drizzle/schema-sqlite/migration-audit.ts` — production precedent for `integer.primaryKey({ autoIncrement: true })`
