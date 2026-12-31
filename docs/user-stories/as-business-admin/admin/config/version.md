# US-ADMIN-CONFIG-VERSION: Read Sovrium runtime version & build identity

> **Feature Area**: Admin Dashboard API — Config & Runtime Reflection
> **Schemas**:
>
> - API — `src/domain/models/api/admin/config/version.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`config.version.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/config/version`
>
> **E2E Specs**: `specs/admin/config/version.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`GET /api/admin/config/version` answers five facts about the running process: the Sovrium version, the build commit, the active database runtime, the Bun runtime version, and the process boot timestamp.

### Why this is one endpoint, not several

`/api/admin/config/version` deliberately returns _only_ version-class metadata: `version`, `commit`, `runtime`, `nodeVersion`, `startedAt`. The live configuration ([`schema.md`](./schema.md)), the declared variables ([`env.md`](./env.md)) and the instance facts ([`instance.md`](./instance.md)) are their own reads. Splitting these by purpose keeps each endpoint small and lets its `Cache-Control` header reflect what actually changes.

### Vision alignment (docs/vision/VISION.md)

A configuration-driven, self-hosted application platform must let its operators answer "what version am I running?" without shelling into the container. Sovrium's distribution model — standalone binary, Homebrew, Docker — multiplies the number of places a build can come from; without a runtime-introspectable version endpoint, drift between expected and deployed state is invisible.

---

## US-ADMIN-CONFIG-VERSION: Read Sovrium runtime version & build identity

> **Three personas** — same endpoint, three role contexts. RBAC tiers are set by ADR-012; the operator and auditor tiers read the identical response shape.

**As a** Sovrium admin, **I want to** read the running Sovrium version, build commit, active database runtime, Bun version, and process start time, **so that** I can confirm a deploy landed, correlate incident reports against a specific build, and verify which database backend is wired up before debugging a parity bug.

**As a** Sovrium operator, **I want to** read the same version metadata, **so that** I can include it in incident reports and bug filings without needing shell access to the host.

**As a** Sovrium auditor, **I want to** read the version metadata in the same shape my admins see, **so that** my SOC2 / GDPR review documentation reflects the exact build that produced any audit-log entries I am reviewing.

### API Contract

| Endpoint                    | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                        |
| --------------------------- | ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/admin/config/version` | GET    | admin / operator | Returns the canonical `ConfigVersionResponse` shape. Anti-enumeration 404 for any non-admin tier. `Cache-Control: no-store` (values only refresh on process restart, but the `startedAt` field would invalidate any shared cache). Emits `config.version.queried` audit event on success (severity: `info`). |

The endpoint runs in both runtime modes (`postgres` and `sqlite-aio`). The `runtime` field in the response body distinguishes which mode is active.

### Response shape (canonical — see `src/domain/models/api/admin/config/version.ts`)

```jsonc
{
  "version": "0.3.0",
  "commit": "0f00c3da",
  "runtime": "postgres",
  "nodeVersion": "1.3.14",
  "startedAt": "2026-05-09T10:14:32.000Z",
}
```

| Field         | Type          | Source                                                           | Constraint                                                                                                                           |
| ------------- | ------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `version`     | semver string | `package.json#version` baked into the binary                     | Matches `/^\d+\.\d+\.\d+(-.*)?$/` (e.g. `0.3.0`, `1.0.0-beta.4`)                                                                     |
| `commit`      | hex string    | env `SOVRIUM_COMMIT_SHA` (set at build time)                     | 7-40 lowercase hex chars; falls back to `'unknown'` literal if env unset (still a string — never null)                               |
| `runtime`     | enum literal  | env `SOVRIUM_RUNTIME` (set by binary entrypoint)                 | One of `'postgres'` \| `'sqlite-aio'`                                                                                                |
| `nodeVersion` | string        | `Bun.version` (the Bun runtime version, despite the name)        | Field name retained for OpenAPI compatibility with downstream tooling that expects `nodeVersion`; semantically it is the Bun version |
| `startedAt`   | ISO 8601      | captured once at module import time, frozen for process lifetime | `z.string().datetime()` — UTC                                                                                                        |

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                    | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-CONFIG-VERSION-001        | `admin` role receives 200 with the full canonical shape                                                                                                                                                      | ✅     |
| ADMIN-CONFIG-VERSION-002        | `operator` role receives 200 with the same canonical shape                                                                                                                                                   | ✅     |
| ADMIN-CONFIG-VERSION-004        | Unauthenticated caller receives 404 (not 401/403) per anti-enumeration                                                                                                                                       | ✅     |
| ADMIN-CONFIG-VERSION-005        | `member` role receives 404 (not 403) per anti-enumeration                                                                                                                                                    | ✅     |
| ADMIN-CONFIG-VERSION-006        | Response `version` matches `/^\d+\.\d+\.\d+(-.*)?$/` (semver) and equals the `package.json` version                                                                                                          | ✅     |
| ADMIN-CONFIG-VERSION-007        | Response `commit` is a 7-40 character lowercase hex string (or the literal `'unknown'` when `SOVRIUM_COMMIT_SHA` is unset)                                                                                   | ✅     |
| ADMIN-CONFIG-VERSION-008        | Response `runtime` is one of `'postgres'` or `'sqlite-aio'` and matches the active database backend                                                                                                          | ✅     |
| ADMIN-CONFIG-VERSION-009        | Response `startedAt` is ISO 8601 UTC, identical across two consecutive calls in the same process (frozen at boot)                                                                                            | ✅     |
| ADMIN-CONFIG-VERSION-010        | Response sets `Cache-Control: no-store` (values can change at process restart; shared caches must not retain `startedAt`)                                                                                    | ✅     |
| ADMIN-CONFIG-VERSION-011        | Each successful call emits a `config.version.queried` audit-log entry with `resource.type='config'`, severity `info`, result `success`, and the caller's actor block                                         | ✅     |
| ADMIN-CONFIG-VERSION-012        | The same actor records one identical role across every audit emit site: an `admin-editor` is recorded `operator` (never the non-human `system`) on both `config.version.queried` and `user.overview.queried` | ✅     |
| ADMIN-CONFIG-VERSION-REGRESSION | Operator can sign in, fetch `/api/admin/config/version`, see the canonical shape, and find the resulting `config.version.queried` entry in `/api/admin/audit-log` filtered by their `actorId`                | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                          | Spec file                            |
| -------------------------------------------------------------------------------------- | ------------------------------------ |
| ADMIN-CONFIG-VERSION-001 .. ADMIN-CONFIG-VERSION-012 + ADMIN-CONFIG-VERSION-REGRESSION | `specs/admin/config/version.spec.ts` |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/config/version.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`config.version.queried`)
- **E2E Spec**: `specs/admin/config/version.spec.ts`

---

## Out of scope

- **Embedding the commit SHA at build time** — this story specifies the read contract and the fallback (`'unknown'`) when `SOVRIUM_COMMIT_SHA` is absent.
- **Release and advisory facts** — [`US-ADMIN-CONFIG-INSTANCE`](./instance.md).

---

## Implementation Notes

- **Process-boot timestamp captured once**: a module-scoped constant, not read at handler invocation. `ADMIN-CONFIG-VERSION-009` asserts two consecutive calls return the same `startedAt`.
- **`Bun.version` is named `nodeVersion`**: the field name is kept for OpenAPI tooling familiarity. Semantically it is the Bun runtime version, and renaming it would break the contract for downstream consumers.
- **`Cache-Control: no-store`**: the `startedAt` field changes on process restart. A shared-cache hit served past a restart would lie.
- **Audit emit on every call**: one `config.version.queried` entry per HTTP call.
- **Anti-enumeration**: the admin gate answers 404 to unauthenticated callers and non-admin roles before the handler runs.

---

## Resolved decisions

| #   | Decision                                                                        | Source                                                                            |
| --- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| C1  | RBAC: `auditor` is the minimum tier — read is allowed for all three admin tiers | ADR-012                                                                           |
| C2  | Anti-enumeration 404 for non-admin tiers and unauthenticated callers            | ADR-012                                                                           |
| C3  | `Cache-Control: no-store`                                                       | `startedAt` changes per process restart, invalidating any shared-cache assumption |
| C6  | No `_admin` envelope namespace                                                  | Single-value response, no admin-only extras to surface                            |
| C7  | The endpoint runs the same on SQLite and PostgreSQL                             | The `runtime` field in the body distinguishes them                                |
