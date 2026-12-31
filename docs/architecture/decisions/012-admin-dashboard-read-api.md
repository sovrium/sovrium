# ADR 012: Admin Dashboard Read-API Canonical Pattern

**Status**: Accepted
**Date**: 2026-05-09
**Decision Makers**: Architecture Review
**Related**: [MCP Custom Implementation (ADR-011)](./011-mcp-custom-implementation.md), [Validation Library Split (ADR-001)](./001-validation-library-split.md), [Effect Schema as Domain Layer Dependency (ADR-009)](./009-effect-schema-in-domain-layer.md)

---

## Context

Sovrium's built-in App Admin Dashboard exposes a read-API surface across 13 domains (automations, tables, forms, pages, buckets, users, AI, webhooks, real-time, email, search, connections, runtime config). The audit-log keystone (`US-ADMIN-AUDIT-LOG`, landed earlier) covers the canonical event timeline ("what happened"); these read endpoints cover per-domain resource state ("what currently exists").

Without explicit conventions, the 13 domains would each invent their own pagination shape, RBAC tier, soft-delete semantics, body-redaction rules, and bulk-read URL structure. That heterogeneity multiplies maintenance cost, breaks cache invariants, and creates the kind of API surface where every endpoint requires its own onboarding documentation.

This ADR locks the **canonical pattern** that all admin read endpoints follow. The pattern is grounded in primitives the keystone already shipped: `requireAdminRole(['admin'|'operator'|'auditor'])`, `cursorPaginationQuerySchema`, `cursorPaginationResponseSchema`, the actor/resource/severity shared schemas, and the dot-namespaced action catalog.

> **Amendment (2026-08-08).** This list originally also named `adminRoute({ runtimes: ['postgres'] })`. That helper attached an `x-sovrium-runtimes` OpenAPI annotation describing a `501 requires-postgres` degradation contract. The contract was withdrawn when every route learned to serve both database engines, no admin route ever consumed the helper, and the helper has been deleted. Declare OpenAPI routes with `createRoute` from `@hono/zod-openapi`, and raise `UnsupportedInSqliteError` from a handler if a route genuinely cannot serve SQLite.

This ADR records only the binding decisions and their consequences.

---

## Decisions

The 9 cross-cutting questions raised during design were resolved on 2026-05-09. Each is binding for all subsequent admin read-endpoint user stories.

### D1: First endpoint to author

`US-ADMIN-CONFIG-VERSION` (`GET /api/admin/config/version`) — single-value reflection of `package.json` version, git SHA, runtime, Bun version, and process boot timestamp. Validates every cross-cutting layer (RBAC middleware, runtime gate, audit emit, anti-enumeration) at the cheapest possible cost — no DB queries, no business logic, no `_admin` envelope plumbing.

**Status**: contract in 0.4.0 (12 ACs, 12 RED specs, 1 new action code `config.version.queried`).

### D2: Soft-delete visibility default

Admin list endpoints default to `?include_deleted=false`. Operators opt in via `?include_deleted=true` to see soft-deleted rows.

> **Amendment (2026-12-24).** The opt-in shows more rows on one list only: the form submissions of a form (`GET /api/admin/forms/:formName/submissions`), whose rows can be soft-deleted. The buckets, automation runs and forms lists accept the flag without a `400` and answer the same list whatever its value: a bucket is built in or declared, a form is declared in the configuration, and a run is never soft-deleted (`ADMIN-BUCKETS-LIST-007`, `ADMIN-AUTOMATIONS-RUNS-LIST-009` and `-010`, `ADMIN-FORMS-LIST-007` and `-008`). No other admin list declares it. On the submissions list, leave the flag out to hide deleted rows (`ADMIN-FORM-SUBMISSIONS-LIST-015`).

Mirrors the existing per-table `/trash` convention. New admins lurking in the dashboard see the same row count as production users — no "where did this row go?" confusion.

### D3: Admin-vs-public endpoint relationship

Admin endpoints are **supersets** of public endpoints. A single handler emits two response shapes via field projection:

- **Public** shape: lean canonical response (e.g., `automationRunSchema`).
- **Admin** shape: superset adding a `_admin: { auditTrailCount, lastModifiedBy, deletedAt, ... }` namespace with operator-grade extras.

This avoids parallel codepath maintenance. Public endpoints continue returning the lean shape; admin endpoints opt into the `_admin` block. The risk to track: when the canonical resource shape evolves, both branches must stay in lock-step.

### D4: No mega-rollup `/api/admin/dashboard/summary`

Per-domain `/overview` endpoints only. The dashboard fires 14 parallel `/overview` requests; HTTP/2 multiplexing makes this cheap, tiles paint progressively, and one slow domain doesn't stall the whole load. A mega-rollup can be added later non-breakingly if profiling demands it.

### D5: Overview `series` rollup baked in

`/overview` responses ship fixed-bucket time-series — `1h` buckets for 24h periods, `1d` buckets for 7d/30d. Saves ~10x bandwidth versus raw-timestamp responses and gives dashboards chart-ready data without client-side rollup. Custom intervals via `?interval=` deferred to v2.

### D6: Detail-endpoint audit-trail is opt-in

`GET /api/admin/<domain>/<resource>/:id?audit=N` returns the last `N` audit entries inline (max 50, default omitted). Default-off keeps the canonical detail response stable and small. Cursor-paginated `/api/admin/audit-log` remains the source of truth for full history.

### D7: New env var `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`

Forms, webhooks, and emails carry potentially-sensitive bodies. The keystone already shipped `AI_AUDIT_CAPTURE_BODIES_ALLOWED` for the AI domain (different threat model: provider data leakage). For the other body-bearing domains, introduce one new env var: `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`.

**Two env vars total**, never 14. This follows the precedent locked in the keystone's §12 (Q3): operator-controlled compliance concerns belong in env vars, not schema.

### D8: Bulk read URL convention

`POST /api/admin/<domain>/<resource>/_bulk` for fetching many records by ID in one call. Underscore prefix is unambiguous (no real resource starts with `_`), Hono path matching is straightforward, and the convention extends symmetrically to future `_archive` / `_purge` operations. The Google AIP `:bulkRead` syntax was rejected for client-parser conflicts (colon collides with port-number parsing in some HTTP libraries).

### D9: Canonical list-endpoint helper

`createAdminListEndpoint(...)` at `src/presentation/api/admin/_shared/list-endpoint.ts`. Matches the existing `createAuthInstance` / `createAuthLayer` factory naming convention.

**Deferred** to the first endpoint that actually needs it (likely `US-ADMIN-FORMS-LIST` per the sequencing in the research doc) — `US-ADMIN-CONFIG-VERSION` is single-value and doesn't exercise the list pattern. YAGNI.

**Not built.** The endpoints that followed are declared as read operations (`src/application/use-cases/admin/*-read-operations.ts`) and mounted by one registry, `src/presentation/api/admin/read-operation-routes.ts`, which does what the helper was for. The path above does not exist.

### D10: Read-action codes deferred per-endpoint

The keystone's 84-action catalog covers mutating events only. The read-API needs ~30 additional codes (`<resource>.{list,detail,overview,bulk}.queried` per domain). These land **per-endpoint as their owning user stories ship** rather than as a one-time bulk addition. `US-ADMIN-CONFIG-VERSION` already added `config.version.queried`; subsequent endpoints follow the same pattern.

### Cache-Control conventions

An admin read answers with one of two headers, chosen on its entry in the read registry (`http` in `AdminReadOperation`):

| Read                                                                                                                                                 | Header                                                                               | Why                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Every read, by default: the lists, the details, the bulk reads, the per-domain `/overview` figures, the config version                               | `Cache-Control: no-store`                                                            | The figures move with every write and the answer depends on who asks, so no copy is kept                                        |
| An entry declaring `http: { conditional }`: the config reflection, the console overview (`/api/admin/overview`), the links, the roles and the groups | `Cache-Control: private, no-cache`, with an `ETag` and `Vary: Cookie, Authorization` | The body is large or rarely moves: the browser keeps it, asks again each time, and a matching `If-None-Match` is answered `304` |

`conditional.ignoreKeys` leaves a per-request key (`generatedAt`) out of the tag. The header of a registry read is set by `src/presentation/api/admin/read-operation-routes.ts` and `src/presentation/api/runtime/conditional-read.ts`, never by an endpoint of its own.

---

## Consequences

### Positive

1. **One canonical endpoint shape** — every admin list / detail / overview / bulk endpoint reuses the same primitives (cursor pagination, RBAC middleware, runtime gating, audit emit, `_admin` envelope). Authors plug a resource into the pattern rather than redesigning conventions per domain.
2. **`_admin` namespace is reserved** — the canonical response shape protects against schema drift between public and admin paths.
3. **Domains fail and slow down alone** — each `/overview` is its own request; the lack of a mega-rollup means one slow domain doesn't poison the whole dashboard.
4. **Two env vars, not fourteen** — `AI_AUDIT_CAPTURE_BODIES_ALLOWED` (existing) + `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` (new) cover all body-redaction policy. Operators don't maintain a long list of compliance toggles.
5. **YAGNI on the helper** — `createAdminListEndpoint` lands when real usage informs the API, not designed in vacuum.

### Negative / Risks

1. **`_admin` envelope discipline is enforced by review, not types** — there's no TypeScript guard preventing a future endpoint from inlining audit-trail count outside the `_admin` namespace. ESLint custom rule possible if drift becomes real.
2. **Read-action codes ship one at a time** — each new endpoint ships its own action code, which means the admin audit log namespace grows incrementally. Risk: a missed code goes unnoticed and reads aren't audited. Mitigation: code review + the canonical `createAdminListEndpoint` helper (when it lands) will require an action code as a constructor argument.
3. **Soft-delete `?include_deleted=true` per call is repetitive** — auditors fetching deleted rows will type the parameter often. If usage data shows >50% of auditor calls include the flag, revisit and consider role-based default.
4. **`series` rollup is fixed-shape** — dashboards needing custom intervals must wait for v2. Acceptable for now: chart libraries (visx) consume the bucketed shape directly.

### Reversal cost

Most decisions are reversible at low cost:

- **D2** (soft-delete default): single env-flag flip.
- **D5** (series rollup): add `?interval=` parameter alongside fixed presets.
- **D9** (helper name): single rename refactor.

Two decisions are expensive to reverse:

- **D3** (superset envelope): retrofitting `_admin` blocks across already-shipped endpoints is a coordinated migration. Lock this early.
- **D8** (bulk URL): clients hard-code URL paths. Changing `/_bulk` later is a v2 contract bump.

---

## Verification

Each subsequent admin read-endpoint user story MUST demonstrate compliance with this ADR:

1. The user story doc names the endpoint shape (list / detail / overview / bulk) and cites the relevant decision (D2-D9).
2. The Zod schema extends `cursorPaginationQuerySchema` for list endpoints (no per-endpoint pagination invention).
3. The Zod response schema includes the `_admin` namespace where superset extras apply (D3).
4. RED specs assert anti-enumeration (404 on unauthenticated), the audit emit, and (where applicable) `?include_deleted` semantics + `_admin` namespace presence.
5. The audit catalog gains exactly the new action code(s) the endpoint emits — not a bulk dump.

The first endpoint to land (`US-ADMIN-CONFIG-VERSION`) ships only the subset of D1+D7 minimum necessary. Subsequent endpoints exercise more of the pattern.

---

## References

- **Keystone ADR-equivalent**: `docs/user-stories/as-business-admin/audit-log/audit-log-canonical-event-store.md` — defines the audit log primitives and the action namespace this ADR extends.
- **First endpoint**: `docs/user-stories/as-business-admin/config/config-version.md` (US-ADMIN-CONFIG-VERSION).
