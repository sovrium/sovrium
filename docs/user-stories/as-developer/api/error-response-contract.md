# Error Response Contract

> **Feature Area**: API - Error Envelope Standardization
> **Implementation**: `src/presentation/api/runtime/auth-helpers.ts` (canonical `unauthorized()` helper) and per-route `c.json(..., status)` calls across `src/presentation/api/`
> **Spec Fixture**: `specs/fixtures/auth.ts` (`expect401Unauthorized()` validates the canonical 401 envelope)
> **E2E Specs**: `specs/api/error-response-contract.spec.ts` (dedicated cross-route sweep), `specs/api/openapi-documentation.spec.ts`, `specs/records-api/batch-operations/batch-update-records.spec.ts`

---

## Overview

Sovrium's HTTP API returns 4xx/5xx responses using a single canonical JSON envelope. Clients can write one decoder for all error responses; SDK authors can rely on stable field names; spec authors can use one fixture (`expect401Unauthorized` and siblings) for all auth failures.

The contract has two shapes (defined in `src/domain/models/api/error.ts`):

**Generic 4xx/5xx envelope** (`errorResponseSchema`):

```typescript
{
  success: false,        // always false for error responses
  message: string,       // human-readable summary
  code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_ERROR'
      | 'CONFLICT' | 'RATE_LIMITED' | 'INTERNAL_ERROR' | 'SERVICE_UNAVAILABLE',
  error?: string,        // optional: error type identifier
  details?: string[],    // optional: extended error details
}
```

**Validation 400 envelope** (`validationErrorResponseSchema`) — used when the failure is a field-level rejection rather than an opaque rule violation:

```typescript
{
  success: false,
  message: string,
  code: 'VALIDATION_ERROR',
  errors: Array<{
    field: string,
    message: string,
    code?: string,
  }>,
}
```

All routes emit this contract.

---

## US-API-ERROR-RESPONSE-CONTRACT: Canonical Error Envelope

**As a** developer integrating with the Sovrium API,
**I want to** rely on a single error response shape across all 4xx/5xx endpoints,
**so that** my client code, SDKs, and integration tests have one decoder, one fixture, and one set of TypeScript types.

### API Examples

**401 Unauthorized** (no auth, expired session, etc.):

```json
{
  "success": false,
  "message": "Authentication required",
  "code": "UNAUTHORIZED"
}
```

**403 Forbidden** (authenticated but insufficient permissions):

```json
{
  "success": false,
  "message": "You do not have permission to create records in this table",
  "code": "FORBIDDEN"
}
```

**404 Not Found** (resource not found OR enumeration protection — same shape so 404s leak no signal about read access):

```json
{
  "success": false,
  "message": "Resource not found",
  "code": "NOT_FOUND"
}
```

**400 Validation Error** (`validationErrorResponseSchema`, with `errors[]` array naming each offending field):

```json
{
  "success": false,
  "message": "One or more fields failed validation",
  "code": "VALIDATION_ERROR",
  "errors": [{ "field": "id", "message": "Cannot write to readonly field 'id'" }]
}
```

**500 Internal Server Error** (unexpected; details intentionally redacted):

```json
{
  "success": false,
  "message": "Internal server error",
  "code": "INTERNAL_ERROR"
}
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                              | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-ERRORS-001                   | An unauthenticated `GET /api/openapi.json` returns the canonical 401 envelope. Every 4xx from a compliant route carries `{ success: false, message, code }`                                                                                                                                            | ✅     |
| API-ERRORS-002                   | A non-admin `PATCH /api/auth/admin/users/:id` returns the canonical 404 envelope with `code: 'NOT_FOUND'` from the stable enum (S1 anti-enumeration, never 403)                                                                                                                                        | ✅     |
| API-ERRORS-003                   | A request against a non-existent table id short-circuits with the canonical 404 envelope (`message: 'Resource not found'`, `code: 'NOT_FOUND'`)                                                                                                                                                        | ✅     |
| API-ERRORS-004                   | A delete on a non-existent record id returns the canonical 404 envelope                                                                                                                                                                                                                                | ✅     |
| API-ERRORS-005                   | `GET /api/analytics/overview` without `from`/`to` returns the canonical 400 envelope whose `errors[]` names each offending field, as asserted by the `expect400ValidationError` fixture                                                                                                                | ✅     |
| API-ERRORS-006                   | A batch create of more than 1000 records returns the canonical 413 envelope, as asserted by the sibling `expect413PayloadTooLarge` fixture                                                                                                                                                             | ✅     |
| API-ERRORS-007                   | An `/api/*` request that outlives `API_TIMEOUT_MS` returns **504**, not 500: the error boundary honours the status a middleware's `HTTPException` already carries                                                                                                                                      | ✅     |
| API-ERRORS-008                   | That timed-out `/api/*` response is the canonical JSON envelope (`errorResponseSchema`) with `code: 'GATEWAY_TIMEOUT'`, never the server-rendered HTML error page                                                                                                                                      | ✅     |
| API-ERRORS-009                   | A failing **page** route still renders the HTML error page with a 500, since the JSON-envelope rule is `/api/*`-scoped (control for API-ERRORS-008)                                                                                                                                                    | ✅     |
| API-ERRORS-REGRESSION            | All cross-route auth-failure paths return the canonical envelope                                                                                                                                                                                                                                       | ✅     |
| API-ERRORS-010                   | An **infrastructure failure** during record UPDATE returns **500**, never a disguised 404                                                                                                                                                                                                              | ✅     |
| API-ERRORS-011                   | An **infrastructure failure** during record DELETE returns **500**, never a disguised 404                                                                                                                                                                                                              | ✅     |
| API-ERRORS-012                   | An **authorization denial** on that same route still returns **404** (S1 anti-enumeration preserved; control for API-ERRORS-010)                                                                                                                                                                       | ✅     |
| API-ERRORS-013                   | A **CHECK constraint violation** returns **400**, not a 409 "Resource already exists"                                                                                                                                                                                                                  | ✅     |
| API-ERRORS-014                   | A **genuine uniqueness conflict** returns **409** on SQLite, matching Postgres                                                                                                                                                                                                                         | ✅     |
| API-ERRORS-015                   | A failed **batch restore** reports 500 with a redacted message: no SQL text, no schema names on the wire                                                                                                                                                                                               | ✅     |
| API-ERRORS-016                   | Batch restore of an **absent id** still returns **404** (legitimate branch preserved; control for API-ERRORS-015)                                                                                                                                                                                      | ✅     |
| API-ERRORS-017                   | On one route, one byte-identical request answers **404** before a fault and **500** after: the failure **origin** alone decides (control for API-ERRORS-010)                                                                                                                                           | ✅     |
| API-ERRORS-DB-FAILURE-REGRESSION | Every database failure class maps to the **same status on both dialects** (run under `eachDialect`)                                                                                                                                                                                                    | [ ]    |
| API-ERRORS-018                   | A **non-JSON body** on `PATCH /api/auth/admin/users/:id` returns a **4xx**, never a 500. A caller's typo must not be relabelled an internal fault and paged via `reportException`                                                                                                                      | ✅     |
| API-ERRORS-019                   | Every storage error path (signed-URL 401/404/400, avatar 400) decodes against the published `ErrorResponse` component, where `message` is required                                                                                                                                                     | ✅     |
| API-ERRORS-020                   | A 401 from the **comment gate** carries `UNAUTHORIZED`, like every other 401 on the API                                                                                                                                                                                                                | ✅     |
| API-ERRORS-021                   | A webhook refusing the request **method** carries `METHOD_NOT_ALLOWED` on its 405                                                                                                                                                                                                                      | ✅     |
| API-ERRORS-022                   | Every records route answers a missing record, a malformed id or a missing table with the same `404` body: `{ success: false, error: "Not Found", message: "Resource not found", code: "NOT_FOUND" }`                                                                                                   | ✅     |
| API-ERRORS-023                   | Every other `404` (the admin, AI, analytics, auth, buckets, OpenAPI and automation roads, a member denied a route, and an `/api/*` path no route matches) answers the same shape: `{ success: false, error: "Not Found", message, code: "NOT_FOUND" }`, with `message` free to name what was not found | ✅     |
| API-ERRORS-024                   | An internal error's `500` body carries `requestId`, the same id as the response's `X-Request-Id` header, and no issue address and no reporting command                                                                                                                                                 | ✅     |
| API-ERRORS-025                   | The HTML error page a visitor sees after an internal error names the request id and links no issue tracker                                                                                                                                                                                             | ✅     |
| API-ERRORS-026                   | The server log line of an internal error names the request id, a signature `[sig:<8 hex>]` that is the same for the same failure, and `sovrium report --request-id <id>`, and carries no issue address                                                                                                 | ✅     |
| API-ERRORS-027                   | A console page whose render fails answers the HTML error page naming the request id its `X-Request-Id` header names, and the server keeps that failure under the id, as it does for any other internal error                                                                                           | ✅     |
| API-ERRORS-028                   | The log line of an internal error the operator can fix (a table dropped under the running app) names the fix, `operator-fixable: database-schema-drift`, and no `sovrium report --request-id` command, while an engine defect's line still names the command                                           | ✅     |
| API-ERRORS-029                   | A server whose public origin is not loopback does not serve the `/test/error` route: it answers `404` like any unknown page, even with `NODE_ENV` unset                                                                                                                                                | ✅     |

### One 404 body (`API-ERRORS-022`)

A missing record, a malformed id and a missing table answer one body on every records route (DEC-247 point 8): the records API's `{ success, error, message, code }` form, which `sanitizeError` answers and the `notFound` helpers share. `API-ERRORS-REGRESSION-3` rolls it up; `API-ERRORS-003` and `-004` read a subset of it through `expect404NotFound`.

### The error boundary must not flatten middleware statuses

`createHonoApp` (`src/infrastructure/server/server.ts`) installs a custom `.onError` handler, which **replaces** Hono's built-in one. Hono's default checks `if ('getResponse' in err)` and honours the response an `HTTPException` already carries. Three rules keep the custom handler equivalent:

1. **Honour the error's own status**: `const status = error instanceof HTTPException ? error.status : 500`. `hono/timeout`'s `HTTPException(504, 'Gateway Timeout')`, mounted on `/api/*` by `applyRequestGuards`, reaches clients as a 504.
2. **Negotiate by ROUTE FAMILY, not by `Accept` header**: `/api/*` is a machine surface and always answers with the canonical JSON envelope; page routes render the HTML error page. Keying on route family means a bare `curl` against `/api/*` still gets JSON.
3. **Log the status actually emitted**: the log line interpolates `status`.

On **page** routes an `HTTPException` carrying an explicit body (`error.res !== undefined`) wins, because the raiser chose that response deliberately. Only bodiless errors fall through to the rendered error page.

`HTTPException` arrives only from Hono middleware; nothing in `src/` raises one directly. `API-ERRORS-007/008/009` pin all three rules, including the page-route control.

#### 504 is reported as `GATEWAY_TIMEOUT`

A 504 carries **`GATEWAY_TIMEOUT`** (`src/infrastructure/server/api-error-envelope.ts`): the request took too long, which a retry does not cure, while `503` / `SERVICE_UNAVAILABLE` says "busy, come back later". The code is a member of the enum in `src/domain/models/api/error.ts`, and API-ERRORS-008 pins it.

The status→code mapping is keyed on **status**, not on the thrown value, because `.onError` is the last-resort boundary — by the time an error reaches it, the status an `HTTPException` chose is the only reliable signal left. Routes that know more return their envelope directly via the `auth-helpers` helpers and never reach this table.

### Each database failure maps to the status that describes it — identically on both dialects

The envelope rules above fix the SHAPE of an error response. These rules fix its STATUS. One sentence: **each database failure class maps to the status that describes it, and maps there identically on SQLite and Postgres.**

| Failure class                   | Status  | Why that status                                           |
| ------------------------------- | ------- | --------------------------------------------------------- |
| Authorization denial            | **404** | S1 anti-enumeration — never 403, never the data           |
| Resource genuinely absent       | **404** | Deliberately indistinguishable from the above             |
| Constraint / validation failure | **400** | The client sent a value violating a declared rule         |
| Uniqueness conflict             | **409** | The one class for which "Resource already exists" is true |
| Infrastructure failure          | **500** | An operator fault — must be alertable, never hidden       |

**Why 400 for a constraint violation**: 409's canonical message is the literal `'Resource already exists'` (`error-sanitizer.ts`), which is false of a CHECK violation, and a `single-select` value outside its configured `options` is invalid client input against a declared schema rule. The specs assert the wire status and leave the mechanism open.

**The origin of a failure decides its status, never its class name and never its message text.** An authorization or absence outcome is a typed error; everything the driver raises is an infrastructure fault, a constraint violation or a uniqueness conflict. The body carries a redacted message on every path.

**API-ERRORS-012 and API-ERRORS-016 are controls.** An infrastructure failure answers 500, and an authorization denial still answers 404, never 403 (S1 anti-enumeration). Both halves are pinned together.

**API-ERRORS-017 pins the origin rule as a contrast.** The same byte-identical PATCH is sent twice, once against a healthy database and once after `DROP TABLE`, and answers 404 then 500. Nothing about the request differs, so the status can only have been decided by where the failure came from. The assertion is on the wire status and not the mechanism.

**Deterministic fault injection.** The spec drops the backing table out from under the running app. The `validateTable` middleware reads the app CONFIG, which still declares the table, so the request reaches the database and fails there. `DROP TABLE` is the one fault that behaves identically on both engines: SQLite refuses to drop an indexed column and has no `ADD CONSTRAINT`.

**Record ids are captured from responses, never hardcoded.** A failed INSERT advances the Postgres identity sequence but not SQLite's rowid counter, so after a rejected insert the same workflow yields different ids per dialect.

### Implementation Notes

- The `unauthorized()`, `forbidden()`, `notFound()`, and `validationError()` helpers at `src/presentation/api/runtime/auth-helpers.ts` are the single source of truth for the canonical envelopes. Routes call `return unauthorized(c)` / `return forbidden(c, message)` / `return notFound(c, message)` / `return validationError(c, errors)` instead of inlining `c.json({ ... }, 4xx)`.
- Canonical 404 + 403 examples for non-auth gates: `src/presentation/api/tables/record-write-handlers.ts` (returns `{ success: false, message: 'Resource not found', code: 'NOT_FOUND' }` for unauthorized resource access — enumeration protection means 403→404 swap on missing read permission, but the envelope shape is identical).
- The internal error type hierarchy (Domain → Application → Infrastructure errors) lives in `docs/architecture/patterns/error-handling-strategy.md`. This contract doc is the user-facing companion to that internal-types doc.
- Spec fixtures in `specs/fixtures/auth.ts` validate the canonical envelope: `expect401Unauthorized`, `expect403Forbidden`, `expect404NotFound`/`expect404AccessDenied`, `expect400ValidationError`, `expect400BadRequest`, and `expect413PayloadTooLarge`. New specs MUST use these instead of inline `data.error === '...'` assertions.

### Implementation References

| Concern                            | File:Line                                               |
| ---------------------------------- | ------------------------------------------------------- |
| Canonical 401/403/404/400 helpers  | `src/presentation/api/runtime/auth-helpers.ts`          |
| Canonical 404 + 403 model          | `src/presentation/api/tables/record-write-handlers.ts`  |
| Canonical 400 (validation)         | `src/presentation/api/tables/record-write-handlers.ts`  |
| Wire schema                        | `src/domain/models/api/error.ts`                        |
| Architecture overview              | `docs/architecture/patterns/error-handling-strategy.md` |
| Spec fixtures (canonical envelope) | `specs/fixtures/auth.ts`                                |

---

## Regression Tests

| Spec ID                                                                       | Workflow                                                                                                                                                                                                                 | Status |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| `API-OPENAPI-004` (in `specs/api/openapi-documentation.spec.ts`)              | 401 envelope on unauthenticated `/api/openapi.json`                                                                                                                                                                      | `[x]`  |
| Multiple in `specs/records-api/batch-operations/batch-update-records.spec.ts` | 15+ assertions on `data.success === false` + `data.code`                                                                                                                                                                 | `[x]`  |
| `API-ERRORS-REGRESSION` (in `specs/api/error-response-contract.spec.ts`)      | Cross-route sweep: 401 (openapi), 404 (auth admin S1 anti-enumeration + table + record), 400 (analytics validation), 413 (batch >1000), 504 (request timeout) all return the canonical shape, plus the HTML-page control | `[x]`  |

The dedicated spec lives in `specs/api/error-response-contract.spec.ts`: `@spec` tests per status × route pair, and a `@regression` sweep that re-runs every status in a single server lifecycle. Each test asserts the wire shape via the matching `expect4xxX()` fixture from `specs/fixtures/auth.ts` — or, for the timeout pair, by parsing the body against `errorResponseSchema` directly — locking the canonical envelope to the public contract.

The timeout trigger is deterministic: a database function (`POST /api/database-functions/slow_report`) whose body sleeps 4 s, served behind `API_TIMEOUT_MS: '2000'`, so the call is guaranteed to outlive the deadline that `applyRequestGuards` mounts on `/api/*`. Without the deadline it would answer `200` at 4 s (the function's own 5 s statement timeout is never reached), so the 504 can only be the deadline's. It needs PostgreSQL, which both the `@spec` tests and the regression's step boot.

A synchronous webhook is not a trigger for it: it answers `202` with its run two seconds before the earlier of the idle guard and the deadline (DEC-1794).

---

## Coverage Summary

| User Story                         | Title                    | Spec Count               | Status  |
| ---------------------------------- | ------------------------ | ------------------------ | ------- |
| US-API-ERROR-RESPONSE-CONTRACT-001 | Canonical Error Envelope | 20 @spec + 2 @regression | Partial |
| **Total**                          |                          | **22 tests**             |         |

The contract is enforced via the `unauthorized()`/`forbidden()`/`notFound()`/`validationError()` helpers and per-route patterns, and is locked by the dedicated `specs/api/error-response-contract.spec.ts` sweep (one test per status × route pair). It is additionally validated indirectly by every other spec that uses `expect401Unauthorized` or asserts `data.success === false`.
