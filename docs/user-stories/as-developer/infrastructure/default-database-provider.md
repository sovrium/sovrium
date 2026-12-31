# Default Database Provider

> **Feature Area**: Infrastructure / Persistence - Database Provider Selection
> **Schema**: `src/domain/models/process-env/database/database-dialect.ts` (`parseDatabaseDialectConfig`, `parseSqliteUrl`, `resolveRuntimeLabel`) + `src/domain/models/api/admin/config/version.ts` (`sovriumRuntimeSchema`)
> **API Routes**: `GET /api/admin/config/version`, `POST /api/ai/rag/search`, `POST /api/ai/rag/rebuild`
> **Use Cases**: `runDatabaseStartup` / `runMigrations` (`src/infrastructure/server/server.ts`, `src/infrastructure/database/drizzle/migrate.ts`)
> **E2E Specs**: `specs/infrastructure/default-database-provider/zero-config-sqlite-default-postgresql-when-configured.spec.ts` (dialect selection + a working instance), `specs/infrastructure/default-database-provider/dialect-aware-ddl-parity-on-sqlite.spec.ts` (generated-DDL parity), `specs/infrastructure/default-database-provider/every-feature-is-reachable-on-sqlite.spec.ts` (SQLite RAG enablement + core-unaffected checks), `specs/infrastructure/default-database-provider/sqlite-runtime-queries-resolve-dialect-correct-tables.spec.ts` (runtime-query dialect parity), `specs/infrastructure/default-database-provider/one-postgresql-connection-budget-per-instance.spec.ts` (PostgreSQL connection budget)

---

## Overview

**SQLite is the zero-config default database**, used automatically when no `DATABASE_URL` is set; PostgreSQL is used when `DATABASE_URL` is configured. It follows the `STORAGE_PROVIDER` auto-fallback and the ecoconception "frugal-by-default, operators opt out" philosophy: the operator opts _into_ PostgreSQL by setting `DATABASE_URL`, never the other way around.

**How dialect selection works** — a single source of truth, `parseDatabaseDialectConfig()` in `src/domain/models/process-env/database/database-dialect.ts`, scheme-discriminates the single `DATABASE_URL` variable:

1. `postgres://` / `postgresql://` → `{ dialect: 'postgres', databaseUrl }`.
2. unset / empty → `{ dialect: 'sqlite', path }` at the default `./.sovrium/database.db` (resolved to an absolute path; under the consolidated data dir, relocatable via `SOVRIUM_DATA_DIR`) — the zero-config default.
3. `file:./x.db` / `file:/abs.db` / `sqlite:./x.db` / `sqlite:///abs.db` → `{ dialect: 'sqlite', path }` at the resolved path.
4. `:memory:` (bare sentinel) → `{ dialect: 'sqlite', path: ':memory:' }` (ephemeral, passed through verbatim).
5. anything else — a bare filesystem path (no scheme) or an unknown scheme such as `mysql://` — throws `Unsupported DATABASE_URL scheme: …` at decode time (fail-loud; the server does not boot).

There is no `SQLITE_PATH` variable: the SQLite file location is chosen through `DATABASE_URL` via the `file:` / `sqlite:` schemes. `parseSqliteUrl()` is the helper that strips the scheme and resolves the path.

The selected dialect drives the Drizzle client (`drizzle-orm/bun-sqlite` over `bun:sqlite`, or `drizzle-orm/bun-sql` for PostgreSQL), the migration set, the Better Auth adapter `provider`, and the operator-facing `runtime` label reported by `GET /api/admin/config/version` (`sqlite-aio` on SQLite, `postgres` on PostgreSQL).

**Scope** — core subset with graceful degradation. SQLite mode supports schema, auth, records CRUD, migrations, and forms. RAG semantic search also works on SQLite (BLOB-stored embeddings + app-side cosine, DEC-029), see `US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-002` below.

---

## US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-001: Zero-config SQLite default + PostgreSQL when configured

**As a** developer,
**I want to** run Sovrium with no `DATABASE_URL` and have it boot a working instance on an embedded SQLite database — yet still use PostgreSQL automatically when `DATABASE_URL` is set,
**so that** I can stand up a fully functional Sovrium app on a fresh machine with zero external infrastructure, and scale up to PostgreSQL without changing any code.

### How It Works

#### Zero-config SQLite default

When no `DATABASE_URL` is set, the server resolves the `sqlite` dialect, creates `./.sovrium/database.db` (under the consolidated data dir; the parent directory is created automatically), auto-applies the SQLite migration set on first boot, and serves the full core surface (schema, auth, records, forms). The startup summary prints `Database: SQLite (<absolute path>)`. The whole `.sovrium/` data dir is relocatable via the `SOVRIUM_DATA_DIR` env var.

#### Choosing the SQLite location via DATABASE_URL

The default `./.sovrium/database.db` location is overridable through `DATABASE_URL` using the `file:` scheme — `DATABASE_URL=file:./data/app.db` (relative) or `DATABASE_URL=file:/var/lib/sovrium/app.db` (absolute). The `sqlite:` scheme is an accepted alias for the same on-disk file (`sqlite:./app.db`, or `sqlite:///abs.db` for an absolute path).

The `:memory:` sentinel is **accepted by the dialect resolver** (`parseSqliteUrl` resolves it to `{ dialect: 'sqlite', path: ':memory:' }`), but the **full server does not run on it**. Because the migration runner and the schema-init/checksum step each open a separate `bun:sqlite` connection — and every `:memory:` connection is an isolated database — tables created by one connection are invisible to the next, so startup fails with `no such table: system_schema_checksum`. `:memory:` is therefore usable at the dialect/library level (e.g. for unit-testing the parser) but not as a full deployment target. `API-DB-PROVIDER-016` states the case.

A single `DATABASE_URL` is the only knob for both engines; there is no `SQLITE_PATH` variable. A bare filesystem path with no scheme (e.g. `DATABASE_URL=./database.db`) is rejected at boot: prefix it with `file:`.

#### PostgreSQL when configured

When `DATABASE_URL` is set to a `postgresql://` URL, the server resolves the `postgres` dialect, connects to PostgreSQL, applies the PostgreSQL migration set, and prints `Database: PostgreSQL`. No SQLite file is created.

#### Runtime reporting

`GET /api/admin/config/version` returns a `runtime` field — `"sqlite-aio"` when SQLite is active, `"postgres"` when PostgreSQL is active — so operators can confirm the backing database without shell access.

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                                                                                                                                                       | Criterion                                                                                                                                                                              | Status |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-DB-PROVIDER-001                                                                                                                                                                                                                                                                                                                           | With no `DATABASE_URL` set, the server boots successfully and `/api/health` returns 200                                                                                                | ✅     |
| API-DB-PROVIDER-002                                                                                                                                                                                                                                                                                                                           | With no `DATABASE_URL` set, a `./.sovrium/database.db` SQLite file is created under the data dir on first boot                                                                         | ✅     |
| API-DB-PROVIDER-003                                                                                                                                                                                                                                                                                                                           | A `file:` `DATABASE_URL` overrides the default location: the SQLite file is created at the configured path, not `./.sovrium/database.db`                                               | ✅     |
| API-DB-PROVIDER-004                                                                                                                                                                                                                                                                                                                           | With a `postgresql://` `DATABASE_URL` set, the server boots on PostgreSQL and no SQLite file is created                                                                                | ✅     |
| API-DB-PROVIDER-005                                                                                                                                                                                                                                                                                                                           | On a fresh SQLite database, the migration set auto-applies at boot: system/auth tables exist after startup                                                                             | ✅     |
| API-DB-PROVIDER-006                                                                                                                                                                                                                                                                                                                           | On SQLite, a dynamic table declared in the schema is created and accepts a record-create request (201)                                                                                 | ✅     |
| API-DB-PROVIDER-007                                                                                                                                                                                                                                                                                                                           | On SQLite, a record round-trips: create → read → update → delete all succeed with the expected status codes                                                                            | ✅     |
| API-DB-PROVIDER-008                                                                                                                                                                                                                                                                                                                           | On SQLite, Better Auth email/password sign-up succeeds and the new user is persisted                                                                                                   | ✅     |
| API-DB-PROVIDER-009                                                                                                                                                                                                                                                                                                                           | On SQLite, sign-in with the signed-up credentials returns 200 with a session cookie                                                                                                    | ✅     |
| API-DB-PROVIDER-010                                                                                                                                                                                                                                                                                                                           | On SQLite, a form submission persists a record that is subsequently readable via the records API                                                                                       | ✅     |
| API-DB-PROVIDER-011                                                                                                                                                                                                                                                                                                                           | On SQLite, `GET /api/admin/config/version` reports `runtime: "sqlite-aio"`                                                                                                             | ✅     |
| API-DB-PROVIDER-012                                                                                                                                                                                                                                                                                                                           | On PostgreSQL, `GET /api/admin/config/version` reports `runtime: "postgres"`                                                                                                           | ✅     |
| API-DB-PROVIDER-013                                                                                                                                                                                                                                                                                                                           | On SQLite, records created before a server restart against the same SQLite database file survive the restart and remain readable                                                       | ✅     |
| API-DB-PROVIDER-014                                                                                                                                                                                                                                                                                                                           | `DATABASE_URL=file:<path>` boots SQLite and creates the database file at the configured path; `/api/health` returns 200                                                                | ✅     |
| API-DB-PROVIDER-015                                                                                                                                                                                                                                                                                                                           | `DATABASE_URL=sqlite:<path>` (alias) boots SQLite identically: the file is created at the configured path                                                                              | ✅     |
| API-DB-PROVIDER-016                                                                                                                                                                                                                                                                                                                           | `DATABASE_URL=:memory:` — dialect resolver accepts it, but the full server cannot boot on it (see note); it serves the parser at the library level only                                | [ ]    |
| API-DB-PROVIDER-017                                                                                                                                                                                                                                                                                                                           | An unknown `DATABASE_URL` scheme (e.g. `mysql://`) fails the server boot with `Unsupported DATABASE_URL scheme`                                                                        | ✅     |
| API-DB-PROVIDER-018                                                                                                                                                                                                                                                                                                                           | A bare-path `DATABASE_URL` (no scheme, e.g. `./database.db`) fails the server boot: the operator must prefix it with `file:`                                                           | ✅     |
| API-DB-PROVIDER-019                                                                                                                                                                                                                                                                                                                           | A `postgresql://` `DATABASE_URL` still selects PostgreSQL after scheme discrimination (`runtime: "postgres"`), so the pg branch is unbroken                                            | ✅     |
| API-DB-PROVIDER-020                                                                                                                                                                                                                                                                                                                           | On SQLite with `auth` configured AND a `created-by` field, the server boots and `/api/health` returns 200, since `ensureBetterAuthUsersTable` is dialect-aware                         | ✅     |
| API-DB-PROVIDER-021                                                                                                                                                                                                                                                                                                                           | On SQLite with `auth` configured but NO authorship fields, the server boots: the validator stays gated by `needsUsersTable(tables) && hasAuthConfig`                                   | ✅     |
| API-DB-PROVIDER-022                                                                                                                                                                                                                                                                                                                           | On SQLite with `auth` configured AND an `updated-by` field, the server boots: `ensureUpdatedByTriggerFunction` early-returns on SQLite                                                 | ✅     |
| API-DB-PROVIDER-036                                                                                                                                                                                                                                                                                                                           | A mixed-case PostgreSQL scheme (`Postgres://`) routes to the PostgreSQL branch, and boot does not fail with `Unsupported DATABASE_URL scheme` (RFC 3986: schemes are case-insensitive) | ✅     |
| API-DB-PROVIDER-037                                                                                                                                                                                                                                                                                                                           | A misrouted `DATABASE_URL` carrying a password is refused with the password redacted: the password reaches neither stdout nor stderr                                                   | ✅     |
| API-DB-PROVIDER-038                                                                                                                                                                                                                                                                                                                           | The redacted refusal stays diagnosable: it still names the scheme as typed, the host, the port and the database, with `***` standing in for the password alone                         | ✅     |
| API-DB-PROVIDER-039                                                                                                                                                                                                                                                                                                                           | No boot-failure path leaks the password: neither the unsupported-scheme refusal nor the unreachable-host failure emits it on any stream                                                | ✅     |
| The matching `API-DB-PROVIDER-REGRESSION` (full provider journey: boot no-config SQLite server → migrations apply → sign up + sign in → create/read records → confirm `runtime` is `sqlite-aio`) is documented in the bottom "Regression Tests" table — regression workflows are architectural artifacts, not individual acceptance criteria. |

### Implementation Notes

- **Single source of truth**: `parseDatabaseDialectConfig()` is the _one_ authority for dialect selection. `getCurrentRuntime()` in `runtimes.ts` and `resolveRuntimeLabel()` both delegate to it — no third detection vocabulary exists. A new feature must never re-derive the dialect from `process.env.DATABASE_URL` directly.
- **Frugal-by-default**: SQLite is the default because it requires no external process, no network, and no operator setup — consistent with the ecoconception "operators opt out, never in" rule. Setting `DATABASE_URL` is the opt-_in_ to PostgreSQL.
- **Two migration sets**: SQLite has its own generated migration set under `drizzle/sqlite/`, one `<14 digits>_<label>/migration.sql` folder per migration, discovered the same way the PostgreSQL set is. `runMigrations()` branches on dialect — PostgreSQL keeps `CREATE EXTENSION vector`; SQLite skips it and uses `drizzle-orm/bun-sqlite/migrator`. A fresh `./.sovrium/database.db` auto-applies its migration set on first boot, so zero-config startup is genuinely zero-config.
- **`runtime` is operator-facing**: the version endpoint reports `sqlite-aio` (not the internal `sqlite` dialect literal) because that is the label operators recognize for the All-in-One single-binary deployment mode. `resolveRuntimeLabel()` performs the `sqlite → sqlite-aio` mapping.
- **PostgreSQL path**: the dialect resolver returns the PostgreSQL config verbatim when `DATABASE_URL` is set.
- **`:memory:` accepted by the resolver, but not bootable end-to-end** (`API-DB-PROVIDER-016`): `parseSqliteUrl` accepts `:memory:` and the parser unit test covers it, but the full server cannot boot on it. The migration runner and the schema-init/checksum step open separate `bun:sqlite` connections, and each `:memory:` connection is an isolated database — so the `system_schema_checksum` / migration tables created on one connection are missing on the next, and startup fails with `no such table: system_schema_checksum`. This is an inherent `bun:sqlite` `:memory:` connection-isolation limitation. `:memory:` is library-level only. The restart-persistence criterion (API-DB-PROVIDER-013) is asserted against a real on-disk file.
- **Single env var**: a single `DATABASE_URL` selects both the engine and (for SQLite) the file location. `parseSqliteUrl()` strips the scheme and resolves the path; an unknown scheme or a bare path throws at decode time (fail-loud) rather than silently defaulting.
- **Operator tuning — `DATABASE_POOL_MAX`.** The PostgreSQL connection-pool size, resolved by `parseDatabaseDialectConfig()` and applied in `db-bun.ts`. Defaults to **10**; a missing, non-numeric, or non-positive value falls back to that default (the same parsing convention as `ADMIN_OVERVIEW_BLOCK_TIMEOUT_MS` and `SENTRY_DEDUP_WINDOW_MS`), and it is read once at module load. **SQLite ignores it** — `bun:sqlite` is a single embedded connection, so the knob is PostgreSQL-only. It is a deployment/capacity concern, so an env var, never the app schema.

  Raise it before raising any per-feature concurrency knob that depends on pool headroom. The clearest example is `ADMIN_OVERVIEW_MAX_CONCURRENT` (see `docs/user-stories/as-business-admin/admin/dashboard/overview.md` § Resilience & latency contract): one admin-overview roll-up peaks at ~8 connections, so a second concurrent roll-up already exceeds a default pool of 10: three simultaneous requests queue behind the pool and all time out together. Pool exhaustion presents as **latency**, not as a connection error: queries queue rather than fail, so the symptom surfaces at the request-timeout ceiling and looks like a slow database rather than a saturated pool.

### Where the engines differ

- **Timestamps** (`API-DB-PROVIDER-006/007/013`, `API-SQLITE-DEGRADE-004`): the dialect-aware DDL generator (`table-operations/column-generators.ts`) and the `updated_at` trigger (`generators/trigger-generators.ts`) emit `strftime('%Y-%m-%dT%H:%M:%fZ','now')` for SQLite timestamp `DEFAULT`s, so a stored timestamp is ISO 8601; PostgreSQL uses `CURRENT_TIMESTAMP` / `NOW()`. The records transformer reads SQLite `0`/`1` `checkbox` integers as JS booleans.
- **Form submissions** (`API-DB-PROVIDER-010`): `form-submission-repository-live.ts` resolves its table per dialect through `formSubmissionsTable()` (`drizzle/dialect-schema.ts`): `system.form_submissions` on PostgreSQL, `system_form_submissions` on SQLite.
- **Version route** (`API-DB-PROVIDER-011/012`): mounted in `presentation/api/admin/overview-routes.ts` (`chainAdminRoutes`) behind the `authMiddleware` + `requireAuth` + `requireAdmin` chain; `runtime` is resolved via `resolveRuntimeLabel()`.
- **Admin bootstrap**: `startServer` runs `runMigrations` (idempotent) before the admin bootstrap, so on a fresh SQLite file the `auth_user` / `auth_account` tables exist when `auth.api.createUser` runs.

### The auth-validation helpers are dialect-aware

A SQLite app that configures `auth` AND declares an authorship field (`user` / `created-by` / `updated-by` / `deleted-by`) boots. Both validator helpers in `src/infrastructure/database/auth/auth-validation.ts` take an explicit `dialect: Dialect = defaultDialect()` parameter and branch on it before emitting SQL; `API-DB-PROVIDER-020` / `-022` lock that in.

1. **`ensureBetterAuthUsersTable`** reads `sqlite_master` for the existence check, with `as "exists"` **quoted** (`exists` is a reserved word in SQLite), and `pragma_table_info('auth_user')` for the id column's type, SQLite's analogue of `information_schema.columns`.
2. **`ensureUpdatedByTriggerFunction`** returns early on SQLite, which has no PL/pgSQL.

`bun:sqlite` returns the `EXISTS` column as `0`/`1` while `pg` returns a `boolean`, so the existence check reads it through a unary `!` to give both the same falsy semantics.

`API-DB-PROVIDER-021` asserts the _gating_: with `auth` configured but no authorship fields, the validator does not fire at all and the boot succeeds. The two dialect-aware criteria cannot catch a validator that runs on every app with `auth`, because they only exercise the path where it _does_ fire.

### The scheme refusal never echoes the DATABASE_URL password

Decided in [`DEC-109`](../../decisions.md), locked in by `API-DB-PROVIDER-036..039`.

**The guarantee**: no boot-failure path prints the `DATABASE_URL` password, on either stream. `parseSqliteUrl`'s refusals pass their value through `redactConnectionUrl` before naming it. The PostgreSQL scheme test is case-insensitive at both gates (the routing test in `parseDatabaseDialectConfig` and `PostgresDialectSchema`'s pattern check), so `Postgres://` reaches the PostgreSQL branch. `postgresql+psycopg://` and `jdbc:postgresql://` are other tools' dialects: they are refused by design, with the password masked.

**Why the message names the URL at all.** An operator who typed `postgress://` needs to see what they typed: that is the whole diagnosis. The same message invites the operator to report it, so it must be safe to paste (standing rule **S4**). `postgresql+psycopg://sovrium:***@db.example.com:5432/appdb` still names the scheme as typed, the host, the port and the database. `API-DB-PROVIDER-038` asserts those surviving parts positively, so "redact the URL" cannot be implemented as "stop naming the URL".

**One canonical redactor**, `redactConnectionUrl` in `src/domain/kernel/sanitize/redact-connection-url.ts`: pure, domain-layer, the counterpart of the single `sanitizeRichTextHTML` (S2). It is **total** (it never throws, since it runs on the error path) and **string-level, not `new URL`-based**: `new URL` throws on a bare path (`./database.db`), percent-encodes the password so that it no longer matches the environment's value, and does not read the credentials of a `jdbc:` address.

**One redactor for every site.** Any site that interpolates a `DATABASE_URL`-shaped value into operator-facing text routes through `redactConnectionUrl`; do not add a second redactor.

### Implementation References

- **Dialect Resolver**: `src/domain/models/process-env/database/database-dialect.ts` (`parseDatabaseDialectConfig`, `parseSqliteUrl`, `resolveRuntimeLabel`, `DEFAULT_SQLITE_PATH`)
- **Connection-URL Redactor**: `src/domain/kernel/sanitize/redact-connection-url.ts` (`redactConnectionUrl` — the single canonical redactor, DEC-109)
- **Drizzle Client**: `src/infrastructure/database/drizzle/db-bun.ts` (dual-client `getDb()` — `bun:sqlite` vs `bun:sql`)
- **Facade Seam**: `src/infrastructure/database/drizzle/db.ts` (`db` facade type + `getPgDb()` escape hatch)
- **Migrations**: `src/infrastructure/database/drizzle/migrate.ts` (dialect-branched `runMigrations`)
- **Version Endpoint Schema**: `src/domain/models/api/admin/config/version.ts` (`sovriumRuntimeSchema` — `'postgres' | 'sqlite-aio'`)
- **Better Auth Adapter**: `src/infrastructure/auth/better-auth/auth.ts` (`provider` switched per dialect)
- **Server Boot**: `src/infrastructure/server/server.ts` (`runDatabaseStartup` always runs; `databaseStartupLabel` summary line)
- **Dialect-aware column DDL**: `src/infrastructure/database/table-operations/column-generators.ts`
- **Auth validators**: `src/infrastructure/database/auth/auth-validation.ts` (`ensureBetterAuthUsersTable`, `ensureUpdatedByTriggerFunction`)
- **Lookup view + INSTEAD OF triggers**: `src/infrastructure/database/lookup/lookup-view-generators.ts`
- **Runtime detection helper**: `src/infrastructure/database/unsupported-in-sqlite.ts` (`isSqliteRuntime`)

### Related stories

Two neighbouring questions live in their own stories rather than here, because each resolves table objects by a different mechanism (DEC-082):

- **`US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-004`** (below) — is the DDL Sovrium _generates_ per field type SQLite-flavoured? (`API-DB-PROVIDER-023` … `-030`)
- **`US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-003`** — do the queries Sovrium _runs_ afterwards name dialect-correct tables? (`API-DB-PROVIDER-031` … `-035`)

The auth-validation helpers (`API-DB-PROVIDER-020` … `-022`) stay in this story: their observable is a successful **boot**, which is this story's subject, and they are documented under "The auth-validation helpers are dialect-aware" above.

---

## US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-004: Dialect-aware DDL parity on SQLite

**As a** developer self-hosting on the zero-config SQLite default,
**I want to** get the same declarative schema features PostgreSQL gives me, emitted as SQL that SQLite actually accepts,
**so that** a field type which works on PostgreSQL does not crash my boot on SQLite.

### Why this is a separate story

`-001` answers "which engine does Sovrium pick, and does a working instance run on it?" — `DATABASE_URL` parsing, boot, records, auth, the runtime label, the refusal paths. This story answers a different question: **given** that SQLite was picked, is the SQL Sovrium _generates_ for each field type SQLite-flavoured?

The two are independent failure modes. Selection can be perfect and a `multiple-attachments` field still emit `jsonb_array_length`, which SQLite rejects at `CREATE TABLE` time. Conversely every generator can be dialect-correct while the URL routes to the wrong engine entirely.

### Acceptance Criteria

| Spec ID             | Criterion                                                                                                                                             | Status |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-DB-PROVIDER-023 | On SQLite with a `type: 'user'` field, the foreign-key constraint references `auth_user(id)` (not `auth.user(id)` which is PG-only)                   | ✅     |
| API-DB-PROVIDER-024 | On SQLite with a `multiple-attachments` field that has `maxFiles`, the CHECK constraint uses `json_array_length` (not `jsonb_array_length`)           | ✅     |
| API-DB-PROVIDER-025 | On SQLite with an `array` field that has `maxItems`, the CHECK constraint uses `json_array_length` (not `array_length(col, 1)`)                       | ✅     |
| API-DB-PROVIDER-026 | On SQLite with a `multi-select` field that has constrained options, the CHECK constraint is omitted (subqueries are prohibited in SQLite CHECKs)      | ✅     |
| API-DB-PROVIDER-027 | On SQLite with a `color` field, the CHECK constraint uses `GLOB` (not regex `~` which is PG-only)                                                     | ✅     |
| API-DB-PROVIDER-028 | On SQLite, all `DROP TABLE` / `DROP VIEW` / `DROP COLUMN` statements omit the `CASCADE` keyword (FK semantics governed by `PRAGMA foreign_keys = ON`) | ✅     |
| API-DB-PROVIDER-030 | On SQLite with a `lookup` field, the VIEW is created (writable via inline `INSTEAD OF` triggers) without `OR REPLACE` / `STRING_AGG` PG-only keywords | ✅     |

### How It Works

The DDL generators in `src/infrastructure/database/` are factored as `isSqliteRuntime()`-aware branches: every emitter chooses the dialect-correct surface at code-generation time. Together they keep the SQLite path feature-complete to the core subset at the **schema-generation** layer — every declarative schema feature that works on PostgreSQL is also emitted correctly on SQLite, and RAG is not runtime-gated (`US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-002`). Concretely:

- **FK references** (`column-generators.ts`) — a `type: 'user'` field references `auth_user(id)` on SQLite vs `auth.user(id)` on PostgreSQL (no schema-qualified names under SQLite).
- **CHECK constraints** — `json_array_length` (SQLite) vs `jsonb_array_length` / `array_length(col, 1)` (PostgreSQL); `GLOB` (SQLite) vs `~` regex (PostgreSQL); `multi-select` option subqueries are omitted entirely under SQLite (subqueries are prohibited in SQLite CHECK clauses).
- **`DROP` statements** — the `CASCADE` keyword is omitted under SQLite; FK semantics are governed by `PRAGMA foreign_keys = ON` instead.
- **System tables** — `system_sovrium_app_versions` (flat-prefix) under SQLite vs `system.sovrium_app_versions` (schema-qualified) under PostgreSQL.
- **Lookup VIEWs** — `OR REPLACE` and `STRING_AGG` keywords are omitted; SQLite writable-lookup-view support is provided by inline `INSTEAD OF` triggers.

The **auth validators** (`auth-validation.ts`) are dialect-aware by the same mechanism — `ensureBetterAuthUsersTable` branches to `sqlite_master` + `pragma_table_info`, and `ensureUpdatedByTriggerFunction` early-returns because SQLite has no PL/pgSQL — but their criteria (`API-DB-PROVIDER-020` … `-022`) stay under `-001`, where the observable is a successful boot rather than a DDL shape.

### Implementation Notes

Each criterion asserts **two** things, and the second is the load-bearing one: (a) the server reaches `/api/health` — the boot succeeded; and (b) the generated DDL read back out of `sqlite_master` contains the SQLite-flavoured form **and not** the PG-only form. A PG-only spelling would still satisfy (a) whenever the new SQL happened to be syntactically valid on SQLite; only the paired positive/negative `sqlite_master` grep discriminates the two outcomes.

**DDL parity is not query parity.** Everything above concerns the SQL Sovrium _generates_ at schema-init. The SQL it _runs_ afterwards resolves its table objects a different way — through the `resolveDialectSchema()` / `authUsersTable()` selectors in `drizzle/dialect-schema.ts`. See `US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-003` (`API-DB-PROVIDER-031..035`). A future dialect audit must still sweep both layers: a green DDL-parity suite is compatible with a runtime query that names a table which does not exist.

### Implementation References

- **E2E Spec**: `specs/infrastructure/default-database-provider/dialect-aware-ddl-parity-on-sqlite.spec.ts`
- **Dialect-aware column DDL**: `src/infrastructure/database/table-operations/column-generators.ts`
- **Lookup view + INSTEAD OF triggers**: `src/infrastructure/database/lookup/lookup-view-generators.ts`
- **Runtime detection helper**: `src/infrastructure/database/unsupported-in-sqlite.ts` (`isSqliteRuntime`)

---

## US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-002: Every feature is reachable on SQLite

**As a** developer,
**I want to** run Sovrium on a SQLite instance and get the full feature surface — RAG semantic search included — with core operations (records CRUD, auth, startup) never degraded,
**so that** I can self-host on SQLite without crashes and without a second-class capability set.

### How It Works

#### RAG is first-class on SQLite

SQLite mode supports the full surface — schema, auth, records CRUD, forms, migrations, and RAG. No route
is gated on the database engine. On SQLite,
`POST /api/ai/rag/search` returns the ordinary `{ results: [...] }` envelope (an empty corpus degrades to
an empty array, not an error) and `POST /api/ai/rag/rebuild` runs the real re-embed and reports
`status: "completed"`.

The ranked-results, `maxResults` / `minSimilarity`, agent-scoping and cross-dialect-parity coverage lives
in `specs/ai/rag/sqlite-rag.spec.ts` (`APP-AI-RAG-SQLITE-*`). The criteria below keep only the
infrastructure-domain slice: RAG is reachable on SQLite, and core operations on the same instance are
unaffected by it.

#### Core operations are never affected

On the _same_ SQLite instance that serves RAG, core operations succeed normally: records CRUD returns 2xx,
and Better Auth sign-up/sign-in succeed. Nothing in the AI surface spills over into the core subset.

#### AI listeners self-skip

The AI knowledge/compute startup listeners (not HTTP-routed) detect SQLite mode and skip wiring PL/pgSQL
triggers, emitting a warning startup phase instead of crashing — startup completes cleanly on SQLite even
with a RAG agent configured.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                           | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SQLITE-DEGRADE-001        | On SQLite, `POST /api/ai/rag/search` returns HTTP `200` with a `results` array                                                      | ✅     |
| API-SQLITE-DEGRADE-002        | On SQLite, `POST /api/ai/rag/rebuild` returns HTTP `200` with `status: "completed"`: the re-embed runs for real                     | ✅     |
| API-SQLITE-DEGRADE-003        | The SQLite RAG search body is the ordinary results envelope (`{ results: [...] }`) with no `error` field                            | ✅     |
| API-SQLITE-DEGRADE-004        | On the same SQLite instance, a records CRUD request (create) succeeds with a 2xx status: the AI surface never spills over into core | ✅     |
| API-SQLITE-DEGRADE-005        | On the same SQLite instance, Better Auth email/password sign-up succeeds with a 2xx status: auth is not degraded                    | ✅     |
| API-SQLITE-DEGRADE-006        | On a SQLite instance, the server completes startup cleanly with a RAG agent configured                                              | ✅     |
| API-SQLITE-DEGRADE-REGRESSION | Full journey: boot SQLite server → RAG search and rebuild both return `200` → records CRUD + auth still 2xx → clean startup         | ✅     |

### Implementation Notes

- **No route wraps a database-engine gate**, and there is no degradation response to specify: a genuine error uses the ordinary error envelope.
- **How SQLite RAG works**: embeddings are stored as BLOBs and similarity is computed app-side (cosine) rather than by pgvector — see `ai-embedding-repository-live.ts` (DEC-029).
- **AI listeners self-skip**: the AI knowledge/compute listeners are startup services, not HTTP routes. On SQLite they skip wiring PL/pgSQL triggers and emit a warning startup phase instead, so the server boots cleanly. Criterion `-006` covers it.

### Implementation References

- **RAG Routes**: `src/presentation/api/agents/rag-routes.ts` (`POST /api/ai/rag/search` + `/api/ai/rag/rebuild`, mounted with no runtime gate)
- **SQLite Embeddings**: `src/infrastructure/database/repositories/ai/ai-embedding-repository-live.ts` (BLOB-stored embeddings + app-side cosine — the DEC-029 mechanism)
- **Degradation Helpers**: `src/infrastructure/database/unsupported-in-sqlite.ts` (`UnsupportedInSqliteError`, `isSqliteRuntime`) — still used by non-RAG dialect branches
- **Server Boot**: `src/infrastructure/server/server.ts` (`collectAiListenerPhases` — AI-listener self-skip warning phase on SQLite)

---

## US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-003: SQLite runtime queries resolve dialect-correct tables

**As a** developer running Sovrium on its zero-config SQLite default,
**I want to** have every runtime query — not just the DDL generated at schema-init — name the physical table that actually exists on my dialect,
**so that** admin invitations, the activity audit trail and agent approvals behave on SQLite exactly as they do on PostgreSQL.

### How It Works

#### DDL parity is not query parity

`US-…-001`'s `API-DB-PROVIDER-023..030` lock the SQL Sovrium **generates** at schema-init: `isSqliteRuntime()` branches choose the dialect-correct emitter. The SQL Sovrium **runs** afterwards resolves its table names a different way — through the selectors in `src/infrastructure/database/drizzle/dialect-schema.ts` — so a green DDL suite says nothing about the runtime queries. This story owns that second layer.

#### The dialect selectors

SQLite has no schemas: `auth.user` is `auth_user` there, `system.activity_logs` is `system_activity_logs`. Every runtime query resolves its table object through a selector of `src/infrastructure/database/drizzle/dialect-schema.ts` (`resolveDialectSchema()`, `authUsersTable()`, `authAccountsTable()`, `authVerificationsTable()`):

| Call site                                                                       | Selectors                                                               | Criterion                 |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------- |
| Invitations (`auth/better-auth/invitation-queries.ts`)                          | `authUsersTable()` / `authAccountsTable()` / `authVerificationsTable()` | `API-DB-PROVIDER-031`     |
| Activity detail (`database/table-queries/activity-queries.ts`)                  | `authUsersTable()` + `resolveDialectSchema`                             | `API-DB-PROVIDER-033`     |
| Activity write (`database/table-queries/query-helpers/activity-log-helpers.ts`) | `resolveDialectSchema`                                                  | `API-DB-PROVIDER-032`     |
| Agent approvals (`database/repositories/ai/approval-repository-live.ts`)        | `authUsersTable()` + `resolveDialectSchema`                             | `API-DB-PROVIDER-034/035` |

Each criterion asserts an **at-rest** channel (a direct `executeQuery` against the SQLite physical table) alongside the HTTP channel, and runs with `databaseEngine: 'sqlite'`; the same behaviours on PostgreSQL are asserted by `specs/user-management/admin-user-management/invite-user.spec.ts`, `specs/analytics/activity-logging/*.spec.ts` and `specs/ai/agents/approval.spec.ts`.

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                              | Criterion                                                                                                                                             | Status |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-DB-PROVIDER-031                                                                                                                                                                                                  | On SQLite, an admin can issue an invitation: `POST /api/auth/admin/invite-user` returns 200 and the single-use token row lands in `auth_verification` | ✅     |
| API-DB-PROVIDER-032                                                                                                                                                                                                  | On SQLite, creating a record writes an audit row to `system_activity_logs` that `GET /api/activity` lists                                             | ✅     |
| API-DB-PROVIDER-033                                                                                                                                                                                                  | On SQLite, `GET /api/activity/:id` joins `auth_user` and returns the actor's id / email / name                                                        | ✅     |
| API-DB-PROVIDER-034                                                                                                                                                                                                  | On SQLite, a pending agent approval is mirrored into `system_automation_approval_requests`                                                            | ✅     |
| API-DB-PROVIDER-035                                                                                                                                                                                                  | On SQLite, approving an agent action attributes the decision to the approver's real email (resolved from `auth_user`), never an empty string          | ✅     |
| The matching `API-DB-PROVIDER-RUNTIME-QUERY-REGRESSION` (one SQLite server → invite → record create → activity detail → agent approval → approver attribution) is documented in the bottom "Regression Tests" table. |

### Implementation Notes

- **The standing contract (DEC-082 D5)**: a query naming a Better Auth or `system` table must resolve its table object through `dialect-schema.ts`, never by importing a `drizzle/schema*` object directly.
- **The import is often indirect.** The `@/infrastructure/database` barrel re-exports `./drizzle/schema`, so a PostgreSQL table object can be reached without naming that path.

### Implementation References

- **Dialect Selectors**: `src/infrastructure/database/drizzle/dialect-schema.ts` (`resolveDialectSchema`, `authUsersTable`, `authAccountsTable`, `authVerificationsTable`)
- **Site 1 — invitations**: `src/infrastructure/auth/better-auth/invitation-queries.ts`
- **Site 2 — activity detail**: `src/infrastructure/database/table-queries/activity-queries.ts`
- **Site 3 — activity write**: `src/infrastructure/database/table-queries/query-helpers/activity-log-helpers.ts`
- **Site 4 — agent approvals**: `src/infrastructure/database/repositories/ai/approval-repository-live.ts`
- **The list side**: `src/infrastructure/database/repositories/analytics/activity-log-repository-live.ts` (`resolveDialectSchema` + `authUsersTable()`)
- **E2E Specs**: `specs/infrastructure/default-database-provider/sqlite-runtime-queries-resolve-dialect-correct-tables.spec.ts`

---

## US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-005: One PostgreSQL connection budget per instance

**As a** developer operating Sovrium on PostgreSQL,
**I want to** read `DATABASE_POOL_MAX` as the number of connections one instance may hold at any instant,
**so that** I can size a role's `CONNECTION LIMIT`, or share one PostgreSQL server between several apps, from the number I set, and a restart is never refused by a limit the running instance fits in.

### How It Works

#### What counts against the budget

| Source                                                                                | When                                                                  |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| The main pool                                                                         | For the life of the server                                            |
| The migration and schema-initialisation clients                                       | During boot                                                           |
| The PostgreSQL `LISTEN` connections of the AI compute and knowledge listeners, 1 each | For the life of the server, only when the app declares those features |

#### The contract

`DATABASE_POOL_MAX` bounds the **total**: the main pool, the short-lived boot clients and any `LISTEN` connection together never exceed it. The split, the minimum value, and what a smaller value does are decided in DEC-419; the listener that hears what `sovrium seed` and `sovrium import --apply` write while the server runs takes one more connection of the same total, only when the total leaves a request connection beside it (DEC-1676 A3 point 15). SQLite is unaffected — it has no pool.

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                               | Criterion                                                                                                                                                                                                                                                                       | Status |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-DB-PROVIDER-040                                                                                                                                                                                                   | On PostgreSQL, an instance never holds more connections than DATABASE_POOL_MAX, through boot, warm-up and a burst of requests                                                                                                                                                   | ✅     |
| API-DB-PROVIDER-041                                                                                                                                                                                                   | On PostgreSQL, an instance boots and restarts under a role whose CONNECTION LIMIT equals DATABASE_POOL_MAX                                                                                                                                                                      | ✅     |
| API-DB-PROVIDER-042                                                                                                                                                                                                   | On PostgreSQL, a DATABASE_POOL_MAX too small to serve requests and run migrations stops the start with a message naming the minimum                                                                                                                                             | ✅     |
| API-DB-PROVIDER-043                                                                                                                                                                                                   | On PostgreSQL, the listener that hears other processes' writes counts against DATABASE_POOL_MAX: at 3 an instance holds it and never more than 3, at 2 it starts without it, never above 2, and says why                                                                        | ✅     |
| API-DB-PROVIDER-044                                                                                                                                                                                                   | On PostgreSQL, writes the database holds 1.5 s stall nothing: at the default budget eight at once are all filed while ordinary writes, reads and a sign-in answer; with a single request connection the slow write is refused within about its hold and everything else answers | ✅     |
| API-DB-PROVIDER-045                                                                                                                                                                                                   | On PostgreSQL with a single request connection, a write refused because it stayed open too long is answered 503 with a Retry-After, not 500                                                                                                                                     | ⏳     |
| The matching `API-DB-PROVIDER-CONNECTION-BUDGET-REGRESSION` (one limited role: refused start below the minimum → boot → burst → restart, never above the limit) is documented in the bottom "Regression Tests" table. |

### Implementation Notes

- **The criteria count from outside the process.** Each spec boots against a database it creates itself, so every `pg_stat_activity` row for that database (or for the dedicated role) belongs to the instance under test, and the sampler runs from the `postgres` maintenance database so it never counts itself. A positive control (the count is above zero right after the burst) keeps the upper bound from passing against a sampler that watches nothing.
- **Bytea storage on purpose.** The specs boot without the object-storage fixture, so the storage check reads the database before migrations run.

### Implementation References

- **Pool size**: `src/domain/models/process-env/database/database-dialect.ts` (`resolveDatabasePoolMax`)
- **Main pool**: `src/infrastructure/database/drizzle/db-bun.ts` (`buildClient`, `getDb`, `builtWithoutSettings`)
- **Runtime-settings probe**: `src/infrastructure/database/sql/postgres-client-options.ts` (`probePostgresRuntimeSettings`, `postgresClientOptions`)
- **Boot clients**: `src/infrastructure/database/drizzle/migrate.ts`, `src/infrastructure/database/drizzle/migrate-preflight.ts`, `src/infrastructure/database/schema/schema-initializer-execute.ts`
- **Storage check**: `src/infrastructure/storage/bytea-adapter.ts` (`byteaValidateAndInit`)
- **`LISTEN` connections**: `src/infrastructure/database/ai-compute-listener.ts`, `src/infrastructure/database/ai-knowledge-listener.ts`, and the listener of other processes' writes `src/infrastructure/server/cache/foreign-writes-postgres.ts` (DEC-1676 A3 point 15)
- **E2E Specs**: `specs/infrastructure/default-database-provider/one-postgresql-connection-budget-per-instance.spec.ts`

---

## Regression Tests

| Spec ID                                        | Workflow                                                                                                                                                                                                                                                                                                                                            | Status |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-DB-PROVIDER-REGRESSION`                   | Full provider journey: boot no-config SQLite server → migrations auto-apply → sign up + sign in → create/read/update/delete records → confirm `runtime: sqlite-aio`                                                                                                                                                                                 | ✅     |
| `API-SQLITE-DEGRADE-REGRESSION`                | Full journey: boot SQLite server → RAG search + rebuild both return `200` → records CRUD + auth still 2xx → clean startup                                                                                                                                                                                                                           | ✅     |
| `API-DB-PROVIDER-RUNTIME-QUERY-REGRESSION`     | One SQLite server: admin invite persists a token → record create writes an audit row → activity detail joins `auth_user` → agent approval mirrors and names the approver                                                                                                                                                                            | [ ]    |
| `API-DB-PROVIDER-CONNECTION-BUDGET-REGRESSION` | One role limited to `DATABASE_POOL_MAX` connections: a refused start at `DATABASE_POOL_MAX=1` → boot → 40 concurrent database-backed requests → restart, never above the limit; then, on databases of their own, the listener at 3 and its absence at 2, and writes the database holds 1.5 s beside ordinary traffic at the default budget and at 3 | [ ]    |

---

## Coverage Summary

| User Story                                      | Title                                                   | Spec Count                              | Status      |
| ----------------------------------------------- | ------------------------------------------------------- | --------------------------------------- | ----------- |
| US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-001 | Zero-config SQLite default + PostgreSQL when configured | 25 @spec (24 ✅ + 1 ⏳) + 1 @regression | Implemented |
| US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-004 | Dialect-aware DDL parity on SQLite                      | 7 @regression                           | Implemented |
| US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-002 | Every feature is reachable on SQLite                    | 6 @spec + 1 @regression                 | Implemented |
| US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-005 | One PostgreSQL connection budget per instance           | 3 @spec + 1 @regression                 | Partial     |
| **Total**                                       |                                                         | **41 tests**                            |             |
