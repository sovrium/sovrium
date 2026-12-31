# Function Endpoints: Who May Reach Them, and What They Answer

> **Feature Area**: Automations - Triggers
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` (`path`, `cors`, `auth.type: public`)
> **E2E Specs**: `specs/automations/triggers/webhook-function.spec.ts`
> **Decision**: DEC-1539 point 9 and its Amendments A1, A2 and A3
> **Parent story**: `US-AUTOMATIONS-TRIGGERS-WEBHOOK` (`webhook.md`), which holds the function endpoint itself (`APP-AUTOMATION-TRIGGER-WEBHOOK-041` to `-046`)
> **Status**: `[x]` Complete

## US-AUTOMATIONS-TRIGGERS-WEBHOOK-FUNCTION: A function endpoint that only the callers I meant can reach

**As a** developer serving an automation at an address of my own under `/fn/`,
**I want to** know exactly which browsers and callers reach it, what its answer may and may not carry, and how many of its calls the server holds at once,
**so that** publishing one endpoint for a partner's site opens nothing else of my app, and a burst of calls cannot hold my server.

### Behavior

1. **Who is judged as a cross-site caller.** The cross-site request guard judges a request under `/fn/` only when its path is a function endpoint the app declares. Any other path under `/fn/` is judged as every other request: an app without function endpoints serves its pages under `/fn` as any page, and a signed-in visitor following a link to one from another site is served it.
2. **What a session cookie reaches.** The session cookie is `SameSite=Lax`, so a browser sends it with a call from a page of the app's own site (its subdomains included) and never with a `fetch` from another site. A `session` endpoint called from another site receives no session and answers `404`, whatever its `cors` says. For a page on another site, declare the endpoint `public` and check what it receives, or let that site's server call it with a user's API key in `x-api-key`; an API key is never placed in a page.
3. **What the engine answers itself.** A function's answer may not set `Set-Cookie`, any `Access-Control-*` header, `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Cross-Origin-Resource-Policy`, `Cross-Origin-Opener-Policy` or `Cross-Origin-Embedder-Policy`; `sovrium validate` refuses one declared beside `path`, naming it. A header name that is not a valid header name (a space, a colon, any character outside the header-name characters) is refused the same way. Every function answer carries `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: same-origin`; a browser on a declared origin still reads the answer through CORS.
4. **Runs at once.** A function endpoint holds at most twice its automation's concurrency (`concurrency.limit`, else `AUTOMATION_CONCURRENCY_DEFAULT`, 5 by default): that many runs running and as many waiting for a slot. A call past that is answered `503` with `Retry-After` and starts no run; a waiting call still counts against the 30-second deadline. The hold is taken with its release attached and counted per endpoint path, so a reload of the app neither leaks a slot nor resets the count while earlier runs go on.
5. **A wrong secret and a preflight.** A wrong shared secret is answered `401`, as on every webhook, and starts no run. A preflight (`OPTIONS`) naming a declared origin is answered `204` whatever the endpoint's `auth`, since a browser sends no credential with a preflight, and it starts no run; a preflight from any other origin is answered `404`.
6. **The per-address ceiling.** Every request to `/fn/*` counts against the one per-address budget `/api/*` shares, ahead of the session lookup (`US-SECURITY-API-IP-CEILING`, `API-SECURITY-IP-CEILING-015`). Behind a reverse proxy, `TRUSTED_PROXY_HOPS` must be set, or every caller shares the proxy's budget.
7. **Cancellation at 30 seconds.** The step running at the deadline is stopped: an outbound HTTP request is aborted, a code step's sandbox is ended, and no further statement of a database step is sent. A statement already sent finishes; a step inside a transaction then rolls back, unless the statement in flight was its last, and a statement outside a transaction keeps its effect. Steps already completed are not undone, as for any cancelled run.

### Unit contracts

These are held by unit tests:

- **Cancellation reaches the outbound request.** A function whose `http` step waits on a server that
  never answers is answered `504` at 30 seconds, and that server sees its connection closed within a
  second.
- **Header names.** `sovrium validate` refuses an answer header beside `path` whose name is not a
  valid header name, naming it.
- **The hold on runs at once.** A failure between taking a slot and starting the run releases the
  slot, and a reload of the app keeps counting the runs an endpoint path still holds.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                         | Status |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-001        | A function endpoint answers a wrong shared secret with 401 and a preflight naming a declared origin with 204 whatever its auth, and neither starts a run                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-002        | On a public deployment declaring no function endpoint, a signed-in visitor following a link from another site to a page under `/fn` is served the page                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-003        | A function answer carries `X-Content-Type-Options: nosniff` and `Cross-Origin-Resource-Policy: same-origin`, and `sovrium validate` refuses a function answer declaring `Cross-Origin-Resource-Policy`, naming it | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-004        | A function endpoint holding twice its concurrency answers the next call 503 with `Retry-After`, and the calls it refuses start no run                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-FUNCTION-REGRESSION | A partner's site calls a function endpoint, and every refusal around it holds                                                                                                                                     | ✅     |

### Implementation References

- Routes: `src/presentation/api/automations/function-endpoint-routes.ts`, `src/presentation/api/automations/function-endpoint-handler.ts`, `src/presentation/api/automations/function-endpoint-cors.ts`
- Cross-site guard: `src/presentation/api/middleware/cross-site-request-guard.ts`
- Validation: `src/domain/models/app/automations/trigger/webhook-function-validation.ts`
- E2E Specs: `specs/automations/triggers/webhook-function.spec.ts`
- Manual: `src/domain/models/app/automations/trigger/webhook-function-endpoints.docs.md` (article `trigger-webhook-function`)

---

## Coverage Summary

| User Story                               | Title                                                       | Spec Count              | Status   |
| ---------------------------------------- | ----------------------------------------------------------- | ----------------------- | -------- |
| US-AUTOMATIONS-TRIGGERS-WEBHOOK-FUNCTION | A function endpoint that only the callers I meant can reach | 4 @spec + 1 @regression | Complete |
