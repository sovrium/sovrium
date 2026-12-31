# ADR 018: Table Permissions as Schema Configuration

**Status**: Accepted
**Date**: 2026-06-02
**Decision Makers**: Architecture Review
**Supersedes**: [ADR 006: Table Permission Configuration Storage and Management](./006-table-permission-configuration.md) (the proposed `table_permissions` DB-table + admin-CRUD-API design)
**Related**: [ADR 005: Authorization Strategy](./005-authorization-strategy.md), [ADR 009: Effect Schema as Domain Layer Dependency](./009-effect-schema-in-domain-layer.md), [ADR 013: Ecoconception as Platform Property](./013-ecoconception-as-platform-property.md)

---

## Context

[ADR 006](./006-table-permission-configuration.md) (2025-01-25) proposed storing table and field permissions in a dedicated `table_permissions` PostgreSQL table, mutated at runtime through four admin-only CRUD endpoints (`POST/GET/PUT/DELETE /api/admin/tables/:tableId/permissions`), with an in-memory `Effect.Cache` layer to absorb the per-request lookup cost. The driving requirements were per-table configuration, role-based granularity, field-level control, **runtime changes without restart**, **testability via API**, and secure-by-default fallbacks.

The feature shipped — table-level and field-level permissions are implemented and enforced, and the E2E suite covering them passes with zero `.fixme()`. But the **implementation did not follow ADR 006's storage design**. Permissions ship as **schema configuration**, declared inline on each table in the app schema (`app.tables[].permissions`) and evaluated entirely from the domain models. There is no `table_permissions` table, no admin CRUD API for permissions, and no permission cache layer.

This ADR records why the schema-config path was the right answer, formally supersedes ADR 006's storage design, and grounds the decision in the code that shipped. ADR 006's body is retained as the historical record of the originally-proposed approach (notably, ADR 006 itself rejected an "Alternative C: Configuration Files" — the shipped reality is a refined, schema-native form of that alternative, and the reasons ADR 006 gave for rejecting it no longer hold under Sovrium's configuration-as-code model; see [Rationale](#rationale) §5).

### What actually shipped

Permissions are a `Schema.optional(TablePermissionsSchema)` field on the table schema:

- **Schema definition**: `permissions: Schema.optional(TablePermissionsSchema)` on `TableSchema` (`src/domain/models/app/tables/table.ts`), with the permission shapes in `src/domain/models/app/tables/permissions.ts` (`TablePermissionsSchema`, `FieldPermissionSchema`, `TableFieldPermissionsSchema`) and row-level predicates in `row-level-permissions.ts`.
- **Permission model**: each operation (`read`, `comment`, `create`, `update`, `delete`) accepts one of three forms — `'all'` (everyone, incl. unauthenticated), `'authenticated'` (any logged-in user), or a role-name array (`['admin', 'editor']`). Omitted operations default to **deny**. Field-level control is a `fields[]` array of `{ field, read?, write? }` using the same three-form system.
- **Evaluation**: pure functions in `src/domain/models/app/auth/permission-evaluator-service.ts` (`hasReadPermissionForRoles`, `hasCreatePermissionForRoles`, `hasUpdatePermissionForRoles`, `hasDeletePermissionForRoles`, `resolveInheritedPermissions`, …) decide access from the schema config plus the requester's effective roles. No I/O, no DB round-trip. The 2026-10-02 amendment below says how the effective roles are built.
- **Validation**: `src/domain/models/app/tables/table-permission-fields-validation.ts` validates the permission config (e.g. inheritance-chain integrity) at configuration time.
- **Enforcement**: use-cases in `src/application/use-cases/tables/permissions/` (incl. `row-level-enforcement.ts`) consult the evaluators; the presentation layer applies field-level read filtering (`src/presentation/render/resolve/field-permission-filter.ts`) and write validation (`src/presentation/api/runtime/field-permission-validator.ts`).
- **Roles**: admin / member / viewer (per ADR 005 and CLAUDE.md), with custom-role support via `FlexibleRolesSchema`.

> **Amendment (2026-07-30)** — `permanentDelete` and `restore` are not permission keys. The behaviour they would name is deliberately not configurable:
>
> - **Restore shares the `delete` grant.** Restoring is the inverse of soft-deleting, so `handleBatchRestore` and `handleRestoreRecord` both gate on `hasDeletePermission`. One grant keeps the two directions of the same operation together.
> - **Permanent delete is admin-only on every table.** `?permanent=true` erases a row irreversibly; that is not a grant an app config should be able to widen.
>
> `scripts/drift/check-permission-evaluator-drift.ts` fails when a declared permission key has no evaluator and a spec configures it.

> **Amendment (2026-10-02)** — how a table's permissions are evaluated:
>
> - **One effective-roles set per request.** `tableEffectiveRoles` (`src/application/use-cases/tables/user-groups.ts`) builds the caller's roles for a table: the account role, a `group:<name>` role per group membership, and, on a table that declares `rowLevelPermissions`, the caller's assignment roles. Memberships and assignments are resolved for each request and never cached, so a withdrawn one counts no more on the next request. Every table door (records, batch, upsert, comments, MCP tools, restore, the delete form) asks this one set.
> - **Table operations.** That set feeds `hasReadPermissionForRoles` / `hasCreatePermissionForRoles` / `hasUpdatePermissionForRoles` / `hasDeletePermissionForRoles`, most-permissive-wins across the roles. The viewer rule lives in one place, `writingRoles` (`permission-evaluator-service.ts`): a caller whose account role is `viewer` writes as a viewer only, whatever groups she holds.
> - **Field read.** `isFieldReadableByCaller` and `filterReadableFields` (`src/domain/models/app/tables/field-read-filter-service.ts`), group-aware.
> - **Field write.** `forbiddenWriteFields` (`src/domain/models/app/tables/field-write-permission-service.ts`), reached from the API through `validateFieldWritePermissions`.
> - **Server-rendered reads.** A page component reads rows through `readRowsForCaller` (`src/presentation/render/resolve/record-read-gate.ts`), and what the caller may see of a table is stamped into its props from the table API's own programs (`readTableAsCaller`, `src/presentation/render/resolve/caller-table-stamp.ts`), never from a second permission model in the renderer.

The permissions are part of the app definition the schema author writes (YAML/TypeScript), they travel with the app through Git, and they are loaded once when the app boots — exactly the shape of the rest of Sovrium's configuration surface (tables, fields, pages, theme, auth).

---

## Decision

**Table and field permissions are declared as schema configuration on `app.tables[].permissions` and evaluated from the domain models. There is no dedicated `table_permissions` database table and no admin CRUD API for permissions. ADR 006's storage design is superseded.**

### 1. Permissions live in the app schema, next to the table they govern

`app.tables[].permissions` is the single source of truth. A table's access rules sit in the same schema object as its fields, indexes, and relationships — one cohesive, reviewable unit. The shape is `TablePermissionsSchema` (per-operation three-form permissions + a `fields[]` array for field-level control).

### 2. Permissions are evaluated as pure functions, not looked up from a row

Authorization decisions run through the pure evaluators in `permission-evaluators.ts` against the in-memory app config and the requester's roles. No database query, no cache invalidation, no `Effect.Cache` layer — the data is already resident in the loaded app definition.

### 3. Permission changes flow through the schema lifecycle, not a runtime API

Changing a table's permissions means editing the app schema and re-publishing (which, per [DEC-024 / live migration on publish](../../../README.md), can apply live without a full restart). There is **no** `POST/PUT/DELETE /api/admin/tables/:tableId/permissions` surface. The four admin permission endpoints ADR 006 proposed were never built and are not planned.

### 4. Secure-by-default is preserved through omit-means-deny

ADR 006's secure-by-default requirement is met by the evaluation semantics: any operation not granted in the config is denied. Combined with the API layer's anti-enumeration posture (404-not-403 for unauthorized access, per the pre-launch-security checklist S1), the shipped model is at least as restrictive as the DB-table defaults table ADR 006 specified, without needing a defaults-population migration.

### 5. ADR 005 (the authorization _strategy_) is unchanged

This ADR supersedes only ADR 006's _storage and configuration mechanism_. The RBAC + field-level-permission strategy from [ADR 005](./005-authorization-strategy.md) — three default roles, table + field granularity, 404-for-unauthorized — is intact and is precisely what the schema-config path enforces.

---

## Rationale

### 1. Configuration-as-code: permissions are Git-reviewable and travel with the app

Sovrium's thesis is that an application is a reviewable, version-controlled configuration artifact. Permissions are a first-class part of "what the app is" — who may read the salary field is as much app design as the salary field's existence. Putting permissions in the schema means they are diffed in PRs, reviewed alongside the tables they protect, rolled back atomically with the rest of the app definition, and reproducible from the schema alone. A `table_permissions` DB table would split the app's definition across two stores: the structural shape in the schema, the access rules in runtime rows — defeating the single-artifact reviewability that is the whole point.

### 2. No runtime permission-table migrations

A dedicated `table_permissions` table is itself schema that must be created, indexed, constrained (UNIQUE on `(table_id, role)`, FK to `tables`, CHECK on role), and seeded with defaults for every existing table. ADR 006 acknowledged this under its own Negative Consequences ("Migration Complexity"). The schema-config path has **zero** permission-storage migrations: permissions are config, not data, so there is nothing to migrate. This is especially valuable given Sovrium's dual-dialect runtime (Postgres + SQLite, per [ADR 016](./016-dynamic-table-id-shape-alignment.md)) — a `table_permissions` table would have needed cross-dialect DDL and cross-dialect defaults-seeding logic for no behavioural gain.

### 3. Single source of truth eliminates an entire class of drift

With permissions in the schema, the question "what are this table's permissions?" has exactly one answer: read the schema. With a DB table, the schema describes the table's structure while a separate, independently-mutable store describes its access rules — and the two can drift (a table renamed in the schema with stale permission rows pointing at the old `table_id`, permissions for a role that the schema no longer defines, etc.). ADR 006 even listed FK-cascade and CHECK constraints specifically to _manage_ this drift; the schema-config path makes the drift impossible because there is only one store.

### 4. No per-request authorization I/O

Pure-function evaluation against resident config means authorization adds no database latency. ADR 006 flagged this as a Negative Consequence ("every authorization check requires database lookup") and proposed a 5-minute-TTL cache with invalidation-on-update as mitigation — a cache that introduces its own staleness window and invalidation-correctness burden. The schema-config path needs neither the lookup nor the cache: the data is in memory because it is part of the app config, and it is always current with the deployed app.

### 5. The "configuration files" objections from ADR 006 no longer apply

ADR 006 rejected a config-file approach (its Alternative C) for four reasons. Under Sovrium's matured configuration-driven model, each reason is now either resolved or inverted:

| ADR 006's objection to config files                                         | Why it no longer holds                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Not testable via API — E2E tests cannot configure permissions dynamically" | E2E tests configure permissions per-test via `startServerWithSchema({ tables: [{ permissions: … }] }])` — each test boots an app with exactly the permission shape it needs. Dynamic test configurability is fully present; it just happens at the schema/boot boundary, not via a mutation API. |
| "Requires deployment — permission changes need code deployment"             | A permission change is a schema change, which is the _intended_ unit of change for an app. DEC-024 lets additive schema changes apply on publish without a full restart, so the "deployment" cost is the same as any other app edit.                                                             |
| "Multi-tenant challenge — each organization needs separate config"          | Multi-tenancy is handled orthogonally by the `user_access` junction (`UserAccessRowSchema`) and row-level predicates (`RowLevelPermissionsSchema`), not by per-org permission _config_. Per-app permission config is correct precisely because each app's schema _is_ its tenant boundary.       |
| "Merge conflicts — multiple developers changing permissions"                | This is a benefit, not a cost: a permission change that collides in a PR is a change that _should_ be reviewed by both authors. Surfacing it as a Git conflict is the configuration-as-code model working as designed.                                                                           |

> **Amended 2026-12-23** ([ADR-185](./185-customer-organisations-on-better-auth.md)). The answer to the "multi-tenant challenge" changes and its
> conclusion stands. Customers of one app are Better Auth organisations, and the engine limits every
> statement to the caller's own; `user_access` and row rules are groupings inside one customer. All
> customers share the one permission config, which is still not per organisation.

### 6. Aligns with the established "intent in schema, activation in env" principle

Sovrium's recorded design rule (CLAUDE.md; reaffirmed in [ADR 013 §D2](./013-ecoconception-as-platform-property.md)) is that _schema-author-controlled business intent lives in the schema_ while _operator-controlled infrastructure lives in env vars_. Who may read/write a field is squarely schema-author business intent — it is part of how the app is designed to behave, not an operational toggle. A runtime admin API for permissions would have placed business intent in a mutable runtime surface, contradicting this principle. Schema config places it exactly where the principle says it belongs.

---

## Consequences

### Positive Consequences

- **Permissions are reviewable in PRs** alongside the tables they protect, and roll back atomically with the rest of the app definition.
- **Zero permission-storage migrations** across both dialects — permissions are config, not data.
- **Single source of truth** — no schema/permission-store drift is possible.
- **No authorization I/O and no cache** — pure-function evaluation against resident config; no latency, no staleness window, no invalidation-correctness burden.
- **Cohesive app artifact** — an app is fully described by its schema, including its access rules; reproducible from the schema alone.
- **Type-safe at the schema boundary** — Effect Schema (`TablePermissionsSchema`) validates the permission shape when the app config is decoded, per [ADR 009](./009-effect-schema-in-domain-layer.md).
- **Strategy unchanged** — RBAC + field-level permissions + 404-for-unauthorized (ADR 005) are fully preserved.

### Negative Consequences

- **No runtime mutation of permissions without a re-publish.** This is the one genuine capability ADR 006's DB-table design would have offered that the schema-config path forgoes: an admin cannot flip a permission via an API call against a running instance; they edit the schema and publish.
  → **Why acceptable**: a permission change is a deliberate change to how the app behaves and _should_ go through the same review/version-control path as any other app edit. DEC-024's live-apply-on-publish removes the restart cost for additive changes, so the practical latency of a permission change is small. No real Sovrium deployment has needed permission mutation outside the schema lifecycle; the requirement was speculative.
  → **Future escape hatch**: row-level grants that genuinely need runtime mutation (e.g. "grant user X access to record Y") already have a runtime store — the `user_access` junction table (`UserAccessRowSchema`) — which is data, mutated at runtime, and is the correct home for _instance-level_ access grants. The schema config governs _role-level_ policy; `user_access` governs _per-user, per-record_ grants. The two are complementary, and the runtime-mutability need is met where it actually arises.

- **No DB-level audit trail of permission changes.** ADR 006's `created_at`/`updated_at` columns would have tracked when a permission row changed.
  → **Why acceptable**: schema changes are tracked in Git (who/when/why, with full diff and review thread) — a richer audit trail than two timestamp columns. Runtime access _grants_ (the `user_access` rows) retain `created_at`/`created_by` for instance-level audit.

- **A typo in the schema is a deploy-time error, not a runtime-correctable one.** A malformed permission config fails schema decode at boot.
  → **Why acceptable**: this is the desired fail-fast behaviour — an invalid permission config never reaches a running instance. The Effect Schema decode + `table-permissions-validation.ts` catch malformed configs (including circular inheritance) before the app serves a single request.

### Configuration / Code touchpoints (evidence)

- `src/domain/models/app/tables/table.ts` — `permissions: Schema.optional(TablePermissionsSchema)` on `TableSchema` (the `app.tables[].permissions` field).
- `src/domain/models/app/tables/permissions.ts` — `TablePermissionsSchema`, `FieldPermissionSchema`, `TableFieldPermissionsSchema`, role schemas, `UserAccessRowSchema`.
- `src/domain/models/app/tables/row-level-permissions.ts` — `RowLevelPermissionsSchema`, `RowLevelPredicateSchema` (defense-in-depth row predicates).
- `src/domain/models/app/auth/permission-evaluator-service.ts` — pure evaluation functions (`has{Read,Create,Update,Delete}PermissionForRoles`, `writingRoles`, `resolveInheritedPermissions`, …).
- `src/application/use-cases/tables/user-groups.ts` — `tableEffectiveRoles`, the one effective-roles set every table door asks (2026-10-02 amendment).
- `src/domain/models/app/tables/field-read-filter-service.ts` and `src/domain/models/app/tables/field-write-permission-service.ts` — field-level read (`isFieldReadableByCaller`, `filterReadableFields`) and write (`forbiddenWriteFields`).
- `src/presentation/render/resolve/record-read-gate.ts` — `readRowsForCaller`, the server-rendered read gate.
- `src/domain/models/app/tables/table-permission-fields-validation.ts` — config-time validation.
- `src/application/use-cases/tables/permissions/` — enforcement use-cases (`permissions.ts`, `row-level-enforcement.ts`).
- `src/presentation/render/resolve/field-permission-filter.ts` — field-level read filtering.
- `src/presentation/api/runtime/field-permission-validator.ts` — field-level write validation.

---

## Alternatives Considered

### Alternative A: Build ADR 006's `table_permissions` DB table + admin CRUD API as originally proposed

**Approach**: Create the `table_permissions` table, the four admin endpoints, the `Effect.Cache` layer, and the defaults-seeding migration exactly as ADR 006 specified.

**Rejected Because**:

- Splits the app's definition across two stores (schema for structure, DB rows for access), defeating configuration-as-code reviewability.
- Adds cross-dialect permission-storage DDL, defaults-seeding logic, an authorization cache with an invalidation-correctness burden, and four endpoints' worth of API surface — all to deliver a runtime-mutation capability no deployment has needed.
- Reintroduces a schema/permission-store drift surface that FK/CHECK/UNIQUE constraints exist only to _manage_.
- The one capability it uniquely offers (runtime permission mutation) is, for the cases that genuinely need it, already served by the `user_access` junction at the instance-grant level.

### Alternative B: Hybrid — schema config as the default, optional DB-table override per table

**Approach**: Keep schema config as the baseline but allow a per-table opt-in to DB-backed, runtime-mutable permissions.

**Rejected Because**:

- Creates two sources of truth for the same concept and forces every authorization check to first resolve _which_ source governs this table — the worst of both designs.
- No deployment has demonstrated the need for runtime permission mutation that the `user_access` junction does not already cover.
- Violates "single source of truth" (Rationale §3) by construction.

### Alternative C: Store permissions in app schema but materialize a read-only `table_permissions` view for tooling

**Approach**: Keep the schema as the source of truth, but project the resolved permissions into a queryable DB view for admin tooling/observability.

**Deferred (not rejected)**:

- Adds value only if/when admin tooling needs to _query_ effective permissions across many tables at once. No current consumer needs this.
- If a future admin dashboard needs it, it should follow the read-only canonical pattern in [ADR 012](./012-admin-dashboard-read-api.md) (read-API projection), not a writable store. Revisit when such a consumer exists.

---

## Review Date

**2026-12-02** (6 months)

### Review Questions

1. Has any deployment hit a genuine need for runtime permission mutation that the schema lifecycle + `user_access` junction did not cover?
2. Has admin tooling needed to query effective permissions across tables (i.e. is Alternative C now worth building as an ADR-012-style read projection)?
3. Has omit-means-deny + 404-for-unauthorized held up as the secure-by-default contract in security review?
4. Does the resolution of `permissions.inherit` / `override` stay a pure function of the config, applied once before any evaluator judges a caller?
5. Has schema-config permission review in PRs proven sufficient as an audit trail, or is a DB-level change log warranted?

---

## References

- **Superseded ADR**: [ADR 006: Table Permission Configuration Storage and Management](./006-table-permission-configuration.md) — the proposed DB-table + admin-CRUD-API design.
- **Related ADR**: [ADR 005: Authorization Strategy (RBAC + Field Permissions)](./005-authorization-strategy.md) — the unchanged authorization strategy this ADR enforces via schema config.
- **Related ADR**: [ADR 009: Effect Schema as Domain Layer Dependency](./009-effect-schema-in-domain-layer.md) — schema-boundary validation of permission shapes.
- **Related ADR**: [ADR 012: Admin Dashboard Read-API Canonical Pattern](./012-admin-dashboard-read-api.md) — the pattern to follow if effective-permission querying is ever needed (Alternative C).
- **Related ADR**: [ADR 013 §D2: Ecoconception as Platform Property](./013-ecoconception-as-platform-property.md) — reaffirms "schema-author intent in schema; operator concern in env".
- **Related ADR**: [ADR 016: Dynamic-Table Id Shape Alignment Across Dialects](./016-dynamic-table-id-shape-alignment.md) — the dual-dialect context that makes a permission-storage table costlier.
- **Code**: `src/domain/models/app/tables/permissions.ts`, `src/domain/models/app/tables/table.ts`, `src/domain/models/app/tables/row-level-permissions.ts`, `src/domain/models/app/auth/permission-evaluator-service.ts`, `src/domain/models/app/tables/table-permission-fields-validation.ts`, `src/application/use-cases/tables/permissions/`, `src/presentation/render/resolve/field-permission-filter.ts`, `src/presentation/api/runtime/field-permission-validator.ts`.

---

**Last Updated**: 2026-06-02
**Authors**: Product Architecture Team
**Status**: Accepted — supersedes ADR 006's DB-table design ✅
