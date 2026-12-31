# Health Check API

> **Feature Area**: API - System Monitoring
> **Implementation**: `src/presentation/api/compose-api-routes.ts`
> **Schema**: `src/domain/models/api/`
> **API Routes**: `GET /api/health`, `GET /api/health?probe=db`
> **E2E Specs**: `specs/api/health-check.spec.ts`

---

## Overview

Sovrium provides a health check endpoint for monitoring system status. This endpoint is used by load balancers, monitoring tools, and deployment pipelines to verify that the application is running and responsive.

---

## US-API-HEALTH-CHECK: Health Check Endpoint

**As a** developer,
**I want to** check the health status of the application via API,
**so that** I can monitor the system and integrate with deployment tools.

### API Request

```
GET /api/health
```

### Response

```json
{
  "status": "ok",
  "timestamp": "2025-01-15T10:30:00.000Z",
  "app": {
    "name": "my-app"
  },
  "ai": {
    "status": "not_configured",
    "compute": {
      "enabled": true,
      "mode": "baseline-then-refined",
      "refinement": "off"
    }
  }
}
```

When `AI_PROVIDER` is set to a recognised provider, the `ai` block also reports the
configured `provider` (and, when applicable, `model` / `endpoint`), and the AI-compute
`refinement` flips to `"on"` (the deterministic baseline is later refined by the provider):

```json
{
  "status": "ok",
  "timestamp": "2025-01-15T10:30:00.000Z",
  "app": {
    "name": "my-app"
  },
  "ai": {
    "status": "configured",
    "provider": "anthropic",
    "model": "claude-sonnet-5-6",
    "compute": {
      "enabled": true,
      "mode": "baseline-then-refined",
      "refinement": "on"
    }
  }
}
```

The `ai.compute` block is always present (DEC-030 Phase 2): AI-compute fields are
two-phase — a synchronous deterministic baseline (the guaranteed floor) followed by an
async best-effort refinement. `enabled` is always `true` and `mode` is the constant
`"baseline-then-refined"`; `refinement` is `"on"` when a provider is configured/usable
(the baseline is refined), `"off"` when the baseline is the final value.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                   | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-HEALTH-001                   | Returns 200 OK with status `ok` and JSON structure                                                                                                                          | ✅     |
| API-HEALTH-002                   | Includes current ISO 8601 timestamp in response                                                                                                                             | ✅     |
| API-HEALTH-003                   | Does not require authentication                                                                                                                                             | ✅     |
| API-HEALTH-004                   | Reports AI-compute two-phase descriptor `ai.compute = { enabled, mode: 'baseline-then-refined', refinement }`                                                               | ✅     |
| API-HEALTH-005                   | In an app with authentication, an anonymous caller receives only `{ status, version }`: the status and the app version, nothing about the AI provider or the speech service | ✅     |
| API-HEALTH-006                   | A member session receives the same short answer, and an admin session keeps the detailed status with the app version added                                                  | ✅     |
| API-HEALTH-SQLITE-001            | Zero-config SQLite boots and returns 200 health JSON                                                                                                                        | ✅     |
| API-HEALTH-REGRESSION            | Health endpoint returns expected response                                                                                                                                   | ✅     |
| API-HEALTH-DISCLOSURE-REGRESSION | Only an operator session reads the detailed health of an app with authentication                                                                                            | [ ]    |
| API-HEALTH-007                   | `GET /api/health?probe=db` answers 200 with `checks.db: 'ok'` when the database answers                                                                                     | ✅     |
| API-HEALTH-008                   | A database that stops answering makes the probe answer 503 `degraded` with `checks.db: 'timeout'` within its budget, while plain `/api/health` still answers 200            | ✅     |
| API-HEALTH-009                   | A database that refuses connections makes the probe answer 503 `degraded` with `checks.db: 'error'`                                                                         | ✅     |
| API-HEALTH-010                   | In an app with authentication, an anonymous probe receives only `status`, `version` and `checks`, nothing about the AI provider                                             | ✅     |
| API-HEALTH-READINESS-REGRESSION  | The readiness probe tells a live server from a ready one and discloses nothing more                                                                                         | [ ]    |

### What an anonymous caller learns (API-HEALTH-005 / -006)

A load balancer needs one fact from the probe: the server is up. The AI provider, its model and endpoint, the eco-routing decision, whether a local model is reachable and how speech-to-text is wired are operator information.

In an app that declares authentication, an anonymous caller and any session below the admin tier receive exactly `{ "status": "ok", "version": "<app version>" }`, the version being the one the app declares. An admin-tier session keeps the detailed body described above, with `version` added. An app that declares no authentication has no caller to tell apart and keeps the detailed body for everyone.

### Readiness: `?probe=db` (API-HEALTH-007 … -010)

`GET /api/health` answers 200 as long as the process can answer HTTP, which is
what a liveness check needs and what a load balancer, a deploy step or a fleet
agent must NOT use to decide that an instance can take traffic: an instance
whose database is unreachable still answers it. The probe variant asks the one
question that matters for that decision.

```
GET /api/health?probe=db
```

| Database                          | Status | Body                                                                      |
| --------------------------------- | ------ | ------------------------------------------------------------------------- |
| answers `SELECT 1` within 2 s     | 200    | `{ "status": "ok", "version": "…", "checks": { "db": "ok" } }`            |
| does not answer within 2 s        | 503    | `{ "status": "degraded", "version": "…", "checks": { "db": "timeout" } }` |
| fails the query or the connection | 503    | `{ "status": "degraded", "version": "…", "checks": { "db": "error" } }`   |

- **One shape for every caller.** The probe body is the minimal body plus
  `checks`, whoever asks — an admin session included. A readiness answer is
  read by machines; anything an operator wants beyond up/down is in the
  detailed body of the plain route. `version` is present when the app declares
  one, exactly as in the minimal body.
- **The budget is the probe's, not the caller's.** The 2-second timeout runs
  inside the server, so a hung pool connection answers `timeout` instead of
  holding the probe open until the caller gives up and records nothing.
- **Plain `/api/health` does not change.** It never touches the database, so a
  liveness check and a readiness check can point at the same route and still
  disagree when they should.
- **Unknown probe names** (`?probe=cache`) answer 400 rather than silently
  falling back to the static answer — a probe that is misspelt must not report
  ready. Not pinned by a criterion; unit-tested with the parser.

The wire shape is `healthProbeResponseSchema` in
`src/domain/models/api/server/health.ts`.

The failing-database criteria (`-008`, `-009`) run the server against
PostgreSQL through a TCP relay the spec controls: pausing the relay is a
database that stops answering, closing it is one that refuses connections.
SQLite cannot be made to fail `SELECT 1` from outside the process, so the
SQLite half is pinned by the healthy criterion `-007` alone.

### Implementation Notes

- The health endpoint response shape is `{ status: 'ok', timestamp: string, app: { name: string }, ai: { status: 'configured' | 'not_configured', compute: { enabled: true, mode: 'baseline-then-refined', refinement: 'on' | 'off' }, provider?: string, model?: string, endpoint?: string } }`
- The `ai.status` is `'configured'` when `AI_PROVIDER` is set to a recognised provider (`anthropic` / `openai` / `mistral` / `google` / `ollama` / `openai-compatible`), `'not_configured'` otherwise; `provider` / `model` / `endpoint` are present only when configured. When `AI_MODEL` is unset, `model` reflects the configured provider's current default model (e.g. `claude-sonnet-5-6` for `anthropic`) — except `openai-compatible`, which has no universal default and omits `model` until `AI_MODEL` is set
- The `status` field is always the literal `'ok'`
- The `timestamp` is ISO 8601 format with millisecond precision (e.g., `2025-01-15T10:30:00.000Z`)
- The `app.name` field comes from the application schema configuration
- The health route is registered before authentication middleware, making it always accessible
- Response is validated against `healthResponseSchema` before being sent

### Implementation References

- **Route Setup**: `src/presentation/api/compose-api-routes.ts`
- **Response Schema**: `src/domain/models/api/server/health.ts`
- **OpenAPI Schema**: `src/presentation/api/openapi/document.ts`

---

## Regression Tests

| Spec ID                            | Workflow                                       | Status |
| ---------------------------------- | ---------------------------------------------- | ------ |
| `API-HEALTH-REGRESSION`            | Health endpoint returns expected data          | `[x]`  |
| `API-HEALTH-DISCLOSURE-REGRESSION` | Anonymous callers read only status and version | `[x]`  |
| `API-HEALTH-READINESS-REGRESSION`  | The readiness probe reports the database       | `[ ]`  |

---

## Coverage Summary

| User Story        | Title                 | Spec Count               | Status  |
| ----------------- | --------------------- | ------------------------ | ------- |
| US-API-HEALTH-001 | Health Check Endpoint | 10 @spec + 3 @regression | Partial |
| **Total**         |                       | **4 tests**              |         |
