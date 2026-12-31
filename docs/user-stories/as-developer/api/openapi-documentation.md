# OpenAPI Documentation Access Control

> **Feature Area**: API - Documentation Security + document content
> **Implementation**: `src/presentation/api/openapi/routes.ts`
> **Schema**: `src/presentation/api/openapi/document.ts`
> **Middleware**: `src/presentation/api/middleware/auth.ts`
> **API Routes**: `GET /api/openapi.json`, `GET /api/auth/openapi.json`, `GET /api/scalar`
> **E2E Specs**: `specs/api/openapi-documentation.spec.ts`

---

## Overview

Sovrium restricts OpenAPI documentation endpoints to admin users only. This prevents API schema exposure to unauthenticated or non-admin users. When authentication is not configured, these endpoints return 404 (no routes registered).

Beyond access control, the CONTENT of the served document is user-visible: `/api/scalar` renders whatever `/api/openapi.json` says, so the document's advertised server URL and its top-level tag list are what an operator (and any generated client) actually consumes.

---

## US-API-OPENAPI-DOCUMENTATION: Admin Access to OpenAPI Documentation

**As a** developer with admin access,
**I want to** access OpenAPI documentation endpoints,
**so that** I can explore the API specification securely.

### API Endpoints

```
GET /api/openapi.json        → Application API schema (JSON)
GET /api/auth/openapi.json   → Better Auth API schema (JSON)
GET /api/scalar              → Scalar API documentation UI (HTML)
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                 | Status |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-OPENAPI-001          | Admin gets 200 from `/api/openapi.json` with valid OpenAPI JSON                                                                                                                                           | ✅     |
| API-OPENAPI-002          | Admin gets 200 from `/api/auth/openapi.json` with valid auth JSON                                                                                                                                         | ✅     |
| API-OPENAPI-003          | Admin gets 200 from `/api/scalar` with HTML content                                                                                                                                                       | ✅     |
| API-OPENAPI-004          | Unauthenticated request to `/api/openapi.json` returns 401                                                                                                                                                | ✅     |
| API-OPENAPI-005          | Non-admin authenticated request to `/api/openapi.json` returns 404 (S1 anti-enumeration)                                                                                                                  | ✅     |
| API-OPENAPI-006          | All 3 endpoints return 404 when auth is not configured                                                                                                                                                    | ✅     |
| API-OPENAPI-007          | A CUSTOM top-role (`engineer`) operator gets 200 from `/api/scalar` and `/api/openapi.json` (tier-aware guard, not literal `role === 'admin'`)                                                            | ✅     |
| API-OPENAPI-008          | The served document advertises the origin the caller reached the API on, not a hard-coded `localhost:3000`                                                                                                | ✅     |
| API-OPENAPI-009          | When the operator declares `BASE_URL`, the document advertises that public origin instead of the internal request origin                                                                                  | ✅     |
| API-OPENAPI-010          | Every group tag reads as a proper name and every operation resolves to a declared tag, so nothing drops out of the reference navigation                                                                   | ✅     |
| API-OPENAPI-011          | The admin-invitation endpoints (`invite-user`, `accept-invitation`) appear in the catalogue alongside their sibling admin operations                                                                      | ✅     |
| API-OPENAPI-012          | The transform-cache clear endpoint (`DELETE /api/admin/storage/transform-cache`) is catalogued with the response body it actually returns, counts included                                                | ✅     |
| API-OPENAPI-013          | The document is titled, described and versioned after the app (`name`, `description`, `version`), with the engine version kept as the `x-sovrium-version` extension                                       | ✅     |
| API-OPENAPI-014          | The reference page hides the vendor client button, models panel, AI assistant and MCP controls                                                                                                            | ✅     |
| API-OPENAPI-015          | The reference page is titled after the app and reports nothing to the vendor: no usage telemetry, no vendor fonts                                                                                         | ✅     |
| API-OPENAPI-016          | The catalogue lists the routes a declared form answers on (its own page and its submission endpoint) and lists no iframe embed route                                                                      | ✅     |
| API-OPENAPI-017          | The catalogue lists the invitation decline route as a POST, with its request and response bodies published as named schemas                                                                               | ✅     |
| API-OPENAPI-018          | The catalogue describes `GET /api/tables` as the bare array of tables the route sends, each with its id and name, never a `{ tables }` envelope                                                           | ✅     |
| API-OPENAPI-019          | The catalogue lists the `202` accepted-run answer, with its run id and status, on the table button press route and on the manual trigger route, beside their unchanged `200`                              | ✅     |
| API-OPENAPI-020          | The catalogue lists the manual trigger route's answers as exactly `200`, `202`, `400`, `404` and `500`, with no `403`, since a caller without the trigger's role, or none, is answered `404`              | ✅     |
| API-OPENAPI-021          | The catalogue lists the `202` accepted-run answer, with its run id and status, on the page press route, beside its unchanged `200`                                                                        | ✅     |
| API-OPENAPI-022          | The auth library's own schema generator is answered 404 to an anonymous caller and to a member, while the administrator still reads the auth catalogue                                                    | ✅     |
| API-OPENAPI-023          | The catalogue gives an administrator's account removal under the path the server serves, described as a full erasure, and lists no removal path the server does not serve                                 | ✅     |
| API-OPENAPI-024          | The document (`/api/openapi.json`) and the reference page (`/api/scalar`) an administrator is admitted to are sent `Cache-Control` containing `private`, so no shared cache keeps them for another caller | ✅     |
| API-OPENAPI-025          | The catalogue says what a started run's `output` holds: every step's for the manual trigger; for a page press the values its page names, or every step's for an administrator                             | ✅     |
| API-OPENAPI-REGRESSION   | Regression: full admin-only OpenAPI workflow                                                                                                                                                              | ✅     |
| API-OPENAPI-REGRESSION-5 | Regression: the API reference an operator opens is the app reference, free of vendor chrome                                                                                                               | ✅     |
| API-OPENAPI-REGRESSION-6 | Regression: the forms routes an integrator reads are the ones a form answers on                                                                                                                           | [ ]    |

### Document content contract (API-OPENAPI-008 / -009 / -010)

| Concern                  | Contract                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Advertised server        | `servers[0].url` names the operator's real origin, resolved `BASE_URL` first (the declared public origin — correct behind a reverse proxy, where the request the server sees is the internal one), then the origin the caller actually reached the API on                                                                                                                                                         |
| Memoization (constraint) | The origin is injected at SERVE time in the `/api/openapi.json` handler, NOT threaded into the document builder. `getOpenAPIDocument` memoizes per-`App` in a `WeakMap`, and `openapi-schema.test.ts` asserts `getOpenAPIDocument(app) === getOpenAPIDocument(app)` by REFERENCE — making the origin part of the memo key defeats the cache and breaks that unit test                                             |
| Group tag naming         | Top-level tags read as proper names (`Infrastructure`, `Activity`, `Analytics`, `Auth`, `Account`, `AI`, `Automations`, `Admin`, `Agents`, `Session`, `Tables`) beside the per-resource tags already formatted `Table: contacts`. The generic resource fallbacks (`records`, `views`, `buckets`, `forms`, `connections`…) are renamed too — they appear whenever the operator configured no resource of that kind |
| Nav integrity            | Every operation's tag resolves to a declared top-level tag, and no operation is untagged. An operation whose tag is absent from the top-level list silently vanishes from Scalar's navigation, so a rename that desynchronizes `buildTags` from the per-route `tags:` must fail loudly                                                                                                                            |

### The reference belongs to the app (API-OPENAPI-013 / -014 / -015)

The reference an integrator reads, and the client they generate from it, should name the product they are integrating with, not the engine that runs it. The document takes all three from the app (`name`, `description`, `version`), and keeps the engine release as the `x-sovrium-version` extension, where an operator debugging an integration can still find it.

The reference page (`/api/scalar`) ships the vendor's own chrome by default: a button that promotes the vendor's desktop client, a models panel, an AI assistant that sends the document to the vendor, an MCP connection control, usage telemetry and fonts fetched from the vendor. None of it belongs on an operator's self-hosted reference. The page turns each of them off and is titled `<app name> API reference`.

### Every status a route answers is catalogued (API-OPENAPI-019)

DEC-1358: an operation in the catalogue lists every status its route can answer, each with the body schema the server sends. The table button press route (`POST /api/tables/{table}/records/{recordId}/buttons/{fieldName}`) is catalogued with its `200` run result, its `202` accepted run and its refusals; the manual trigger route lists its `202` beside the unchanged `200`. Both `202` bodies are the one accepted-run schema.

The same rule runs the other way (DEC-1490): an operation lists no status its route never sends. A caller without the trigger's role, and an anonymous one, is answered `404` so the route does not reveal which automations exist; its answers are exactly `200`, `202`, `400`, `404` and `500` (API-OPENAPI-020). The page press route (`POST /api/automations/{automationSlug}/form-action`) answers `202` too once its run outlasts the request budget (DEC-1489), and lists it with the same accepted-run body (API-OPENAPI-021).

### The output of a started run is described as it is sent (API-OPENAPI-025)

The `200` of the manual trigger and of the page press carry an `output`. The first holds the outputs of every step of the run, merged into one object, where a later step wins over an earlier one of the same key. The second holds the same for an administrator, and for anyone else the values the controls of her page name (DEC-2244). Each route describes its own.

### An administrator's answer is hers alone (API-OPENAPI-024)

The document names the address the administrator reached the server on, and both it and the reference page are answered only to an administrator. An admitted answer that declares no caching of its own is therefore sent `Cache-Control: private, no-cache`: her browser may keep it and revalidate it, and no shared cache in front of the instance keeps it for another caller.

### Implementation Notes

- OpenAPI routes are only registered when `app.auth` is configured
- When auth is disabled, `setupOpenApiRoutes` returns the app unchanged (404 for all 3 endpoints)
- Auth middleware chain: `authMiddleware(auth)` → `requireAuth()` → `requireAdmin()`
- `requireAdmin()` checks user role via `getUserRole()` from `application/use-cases/tables/user-role.ts`
- Returns 401 for unauthenticated requests, 404 for non-admin authenticated requests
- The `auth` instance is created from `app.auth` config (not the static default export)

### Implementation References

- **Route Setup**: `src/presentation/api/openapi/routes.ts`
- **Admin Middleware**: `src/presentation/api/middleware/auth.ts` (`requireAdmin()`)
- **OpenAPI Schema**: `src/presentation/api/openapi/document.ts`
- **Server Wiring**: `src/infrastructure/server/server.ts` (passes `app` to `setupOpenApiRoutes`)

---

## Regression Tests

| Spec ID                    | Workflow                                        | Status |
| -------------------------- | ----------------------------------------------- | ------ |
| `API-OPENAPI-REGRESSION`   | Admin-only OpenAPI documentation workflow       | `[x]`  |
| `API-OPENAPI-REGRESSION-5` | The reference belongs to the app                | `[x]`  |
| `API-OPENAPI-REGRESSION-6` | The forms routes are the ones a form answers on | `[ ]`  |

---

## Coverage Summary

| User Story                   | Title                        | Spec Count               | Status  |
| ---------------------------- | ---------------------------- | ------------------------ | ------- |
| US-API-OPENAPI-DOCUMENTATION | Admin Access to OpenAPI Docs | 25 @spec + 1 @regression | Partial |
| **Total**                    |                              | **26 tests**             |         |
