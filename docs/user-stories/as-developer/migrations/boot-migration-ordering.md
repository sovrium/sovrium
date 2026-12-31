# Boot-Time Migration Ordering

> **Feature Area**: Migrations - Boot Sequence Ordering
> **Schema**: `src/infrastructure/database/drizzle/migrate.ts`
> **E2E Specs**: `specs/migrations/boot-migration-ordering.spec.ts`

---

## Overview

A self-hosted operator upgrades by replacing the binary and restarting. The new binary
therefore always meets a database that an **older release** provisioned, carrying that
release's migration set and nothing newer. Bringing that database forward is the boot's
first job — and it must finish before any other part of the boot touches a table those
pending migrations create.

This story states that ordering as a guarantee in its own right.

The sibling story `US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY` covers a different half of the
same operator promise: that re-running DDL over an existing database is safe. This one
covers whether the migration phase is reached **at all**.

---

## US-MIGRATIONS-BOOT-MIGRATION-ORDERING: Pending migrations apply before any application code queries the tables they create

**As a** self-hosted operator,
**I want to** replace the Sovrium binary and restart over my existing production database,
**so that** the boot brings my schema forward and serves — no part of the application may
query a table that a still-pending migration is responsible for creating.

### Why the Order Matters

On a platform whose process type is only `web: bin/sovrium start app.ts`, migrating and booting are
the **same action**. A boot that queries a table before the migration that creates it has run can
never recover by itself: it stops before the migration phase, on every restart. Building the auth
instance reads the database (Better Auth reconciles the declared OAuth resources in
`auth.oauth_resource` when it is constructed), so its construction waits for the migrations.

`sovrium migrate` (`US-CLI-MIGRATE-COMMAND`, DEC-100) applies the migrations without booting; it does
not replace this ordering.

### How It Should Work

- The boot MUST complete its migration phase before constructing any component that queries the
  database — the auth instance included. Building the dependency wiring (`createAppLayer`) MUST
  NOT perform database I/O; a Layer is a description, and the description must stay one until
  the program runs.
- After a boot against a database at an older release's baseline, `drizzle.__drizzle_migrations`
  MUST hold a row for every migration the current build ships — the boot drains the migration
  set rather than skipping past it. On a database from before drizzle v1, that includes the
  one-time bookkeeping upgrade: drizzle v1 records applied migrations by `name`, a column
  pre-v1 releases never wrote, so the first boot of a v1 build adds `name` and `applied_at` and
  back-fills every existing row before deciding what to apply.
- The guarantee MUST hold for every auth-enabled app, independent of `MCP_ENABLED`. The
  exposure is `app.auth` being present, not any MCP feature flag.
- The guarantee belongs to the **boot sequence**, not in the plugin: making `mcp()` tolerate a missing
  table would leave the next migration-created table to be queried too early. See DEC-099.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                           | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-BOOT-ORDERING-001 | An auth-enabled app boots and serves against a database left at the previous release's migration baseline           | ✅     |
| MIGRATION-BOOT-ORDERING-002 | That boot applies every pending migration, so `auth.oauth_resource` exists afterwards                               | ✅     |
| MIGRATION-BOOT-ORDERING-003 | The guarantee holds with `MCP_ENABLED` disabled: the exposure is `app.auth` being present, not the MCP feature flag | ✅     |

### Implementation References

- Boot program: `src/index.ts`; layer composition: `src/infrastructure/layers/app-layer.ts`
- Auth instance construction: `src/infrastructure/auth/better-auth/layer.ts`; construction-time resource reconciliation: `src/infrastructure/auth/better-auth/plugins/oauth-server.ts` and `src/infrastructure/auth/better-auth/mcp-resource-server.ts` (`mcpResourceIdentifier`)
- Migration phase: `src/infrastructure/server/server.ts` (`collectInfraPhases` → `runDatabaseStartup`) and `src/infrastructure/database/drizzle/migrate.ts` (`runMigrations`)
- The migration that creates the table: `drizzle/20260826115558_crazy_beyonder/migration.sql`
- Frozen released baseline reused by the specs: `src/infrastructure/database/drizzle/__fixtures__/v0.22.2/pg` — deliberately left in the PRE-v1 flat layout, because that is what makes the boot under test perform the one-time bookkeeping upgrade. Never regenerate it with `drizzle-kit generate` and never convert it with `drizzle-kit up`: a migration's name and the sha256 of its SQL are the property under test
- Migrator-only coverage: `src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts`
- Contract decision: `docs/user-stories/decisions.md` — DEC-099

### Related

- `US-MIGRATIONS-UPGRADE-PATH-IDEMPOTENCY` (DEC-063) — the other half of the upgrade promise: re-running DDL over an existing database must be idempotent. That story assumes the migration phase is reached; this one guarantees it.
- `US-CLI-MIGRATE-COMMAND` (DEC-100) — migrating without booting.
- Migration immutability contract: `docs/infrastructure/database/drizzle.md` §"Migration Immutability (Released Migrations Are Frozen)".

---

## Regression Tests

| Spec ID                              | Workflow                                                                                              | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------- | ------ |
| `MIGRATION-BOOT-ORDERING-REGRESSION` | Operator upgrades an auth-enabled app over a previous-release database; the boot migrates then serves | `[ ]`  |

---

## Coverage Summary

| User Story                            | Title                                                                               | Spec Count           | Status   |
| ------------------------------------- | ----------------------------------------------------------------------------------- | -------------------- | -------- |
| US-MIGRATIONS-BOOT-MIGRATION-ORDERING | Pending migrations apply before any application code queries the tables they create | 3                    | Complete |
| **Total**                             |                                                                                     | **3 + 1 regression** |          |
