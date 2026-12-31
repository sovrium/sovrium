# Trigger Type: Webhook

> **Feature Area**: Automations - Webhook Trigger
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts`
> **Decision**: DEC-878 (conditional `GET`), DEC-1539 point 9 and its Amendments A1, A2 and A3 (function endpoints; a templated answer header)

## US-AUTOMATIONS-TRIGGERS-WEBHOOK: Webhook Trigger

**As a** developer,
**I want to** configure webhook triggers that expose authenticated HTTP endpoints,
**so that** external services can invoke my automations via standard HTTP requests and I can expose automations as callable API endpoints.

### Overview

The webhook trigger exposes a unique HTTP endpoint for each automation at `/api/automations/{automationName}/webhook`. External services (GitHub, Stripe, etc.) can send requests to this endpoint to trigger automation execution. The trigger supports:

- **Multiple authentication methods**: API key, Bearer token, Basic auth, HMAC signature verification, or no auth (public)
- **HTTP method filtering**: Accept only specific methods (POST, GET, PUT, etc.)
- **Request validation**: JSON Schema validation of request body and query parameters
- **Custom response configuration**: Status code, headers, and body template for synchronous responses
- **Rate limiting**: Per-endpoint request throttling
- **Synchronous/asynchronous execution**: `respondImmediately` flag controls whether the response waits for completion

This effectively turns automations into callable API endpoints, enabling patterns like:

- Webhook receivers for third-party services (GitHub, Stripe, Shopify)
- Custom API endpoints for internal tools
- Inter-service communication in microservice architectures
- Public-facing form processing APIs

### Configuration

```yaml
automations:
  # Basic webhook — accepts POST, HMAC-signed, responds immediately
  - name: github-webhook
    trigger:
      type: webhook
      method: POST
      auth:
        type: hmac
        secret: $env.GITHUB_WEBHOOK_SECRET
        algorithm: sha256
        header: X-Hub-Signature-256
        prefix: 'sha256='
      respondImmediately: true

  # API key-protected endpoint with request validation
  - name: create-lead
    trigger:
      type: webhook
      method: POST
      auth:
        type: apiKey
        key: $env.LEAD_API_KEY
        header: X-API-Key
      requestSchema:
        type: object
        properties:
          email:
            type: string
            format: email
          name:
            type: string
            minLength: 1
          company:
            type: string
        required: [email, name]
      response:
        status: 201
        headers:
          X-Request-Id: '{{run.id}}'
        body:
          received: true
          runId: '{{run.id}}'
          email: '{{trigger.data.email}}'
      rateLimit:
        maxRequests: 100
        window: 60

  # Bearer token auth with synchronous response
  - name: stripe-payment
    trigger:
      type: webhook
      method: POST
      auth:
        type: bearer
        token: $env.STRIPE_WEBHOOK_TOKEN
      respondImmediately: false
      response:
        status: 200
        body:
          received: true

  # Basic auth (username + password)
  - name: legacy-integration
    trigger:
      type: webhook
      method: POST
      auth:
        type: basic
        username: $env.INTEGRATION_USER
        password: $env.INTEGRATION_PASS

  # Public webhook — no auth (secured by URL obscurity only)
  - name: status-check
    trigger:
      type: webhook
      method: GET
      auth:
        type: none

  # Multi-method endpoint with query parameter validation
  - name: data-sync
    trigger:
      type: webhook
      method: [GET, POST]
      auth:
        type: apiKey
        key: $env.SYNC_API_KEY
        header: X-API-Key
      querySchema:
        type: object
        properties:
          since:
            type: string
            format: date-time
          limit:
            type: integer
            minimum: 1
            maximum: 1000
        required: [since]

  # HMAC with Stripe-style signature (custom header + prefix)
  - name: shopify-orders
    trigger:
      type: webhook
      method: POST
      auth:
        type: hmac
        secret: $env.SHOPIFY_WEBHOOK_SECRET
        algorithm: sha256
        header: X-Shopify-Hmac-Sha256
      respondImmediately: true
```

### Authentication Methods

| Method   | Config Properties                         | How It Works                                                               |
| -------- | ----------------------------------------- | -------------------------------------------------------------------------- |
| `hmac`   | `secret`, `algorithm`, `header`, `prefix` | Computes HMAC of raw body with secret, compares to signature in header     |
| `apiKey` | `key`, `header`                           | Compares value in specified header to configured key                       |
| `bearer` | `token`                                   | Compares `Authorization: Bearer <token>` header to configured token        |
| `basic`  | `username`, `password`                    | Validates `Authorization: Basic <base64>` header against username:password |
| `none`   | _(none)_                                  | No authentication — endpoint is public (use with caution)                  |

**HMAC Details**:

- `algorithm`: Hash algorithm (`sha1`, `sha256`, `sha512`). Defaults to `sha256`.
- `header`: HTTP header containing the signature. Defaults to `X-Webhook-Signature`.
- `prefix`: Optional prefix prepended to the computed hash before comparison (e.g., `sha256=` for GitHub). Defaults to empty string.
- The HMAC is computed over the **raw request body** (before JSON parsing) to match how services like GitHub, Stripe, and Shopify sign payloads.

**API Key Details**:

- `header`: HTTP header containing the API key. Defaults to `X-API-Key`.
- Comparison is constant-time to prevent timing attacks.

### Trigger Data Context

When fired, the webhook trigger provides the following data to downstream actions:

| Property  | Type   | Description                                       |
| --------- | ------ | ------------------------------------------------- |
| `method`  | string | HTTP method of the incoming request (uppercase)   |
| `headers` | object | Request headers (lowercase keys, string values)   |
| `body`    | object | Parsed request body (JSON). Empty object for GET. |
| `query`   | object | URL query parameters (key-value string pairs)     |
| `path`    | string | Full request path                                 |
| `ip`      | string | Client IP address                                 |

Credential headers are recorded by name only: `cookie`, `set-cookie`, `authorization`, `proxy-authorization`, the header the webhook's own `auth` names (an API key or a signature header), and any header whose name marks a credential (`token`, `secret`, `api-key`, `signature`, `password`) keep their key with the value `***` (`APP-AUTOMATION-TRIGGER-WEBHOOK-026`, `-027`). Authentication runs on the live request before anything is recorded, and a caller signed in with a session is still available to steps as `{{trigger.user.*}}`.

### Request Validation

The optional `requestSchema` and `querySchema` properties accept JSON Schema objects to validate the incoming request body and query parameters, respectively. If validation fails, the endpoint returns `400 Bad Request` with a structured error response following Sovrium's standard error format (`validationErrorResponseSchema`):

```yaml
# Example 400 validation error response
success: false
message: 'Request body validation failed'
code: VALIDATION_ERROR
errors:
  - field: email
    message: 'must be a valid email address'
```

Validation occurs **after** authentication but **before** automation execution.

### Default Trigger Response

When the webhook runs synchronously (`respondImmediately` off, the default), the default body names the run and nothing it read (`APP-AUTOMATION-TRIGGER-WEBHOOK-021`, `-022`):

```json
{ "id": "550e8400-e29b-41d4-a716-446655440000", "status": "completed" }
```

| Field    | Type   | Description                                                                                                                                                                                          |
| -------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`     | UUID   | Run identifier, the `id` the runs API (`/api/automations/runs`) uses.                                                                                                                                |
| `status` | string | `completed`, `completed-with-errors` (a step failed under `continueOnError` and the run went on), `failed`, `skipped`, `cancelled` or `waiting-approval` (the run is paused on an approval request). |

A run whose step failed is answered `500`, with the same two keys, unless `trigger.response.status` is set.

**No step data, whatever the last step was.** The default body carries no step's output and no step's error. A webhook's caller is whoever holds its URL, often a third-party service signed in to nothing, while the run's steps read under the run's own authority: the last step's output is whatever that step read (a record, an agent's answer), and a step's error can quote it (a duplicate value, a refused field). The run's steps, their outputs and its error stay in its run history (`GET /api/automations/runs/{id}`, `runDetailSchema.steps[]`) for whoever may read the run.

**Returning data is opt-in, through a `webhook/response` action.** It answers exactly the status, headers and body it declares, with nothing merged in, and its templates see every earlier step (`-023`; see `US-AUTOMATIONS-ACTIONS-WEBHOOK-RESPONSE`). A body value that is exactly one `{{path}}` keeps the type of what it names: a whole record arrives as a JSON object, a number as a number, a checkbox as `true` or `false`, an empty field as `null`; a path naming nothing leaves its key out; a value mixing text with a template is a string (`APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-002`). A failed step ends the run before any later `webhook/response` step, so a failed run is always answered with the default body (or `trigger.response`).

**Schema**: `webhookDefaultResponseSchema` in `src/domain/models/api/automations/automations.ts`.

**Manual triggers** (`POST /api/automations/{name}/trigger`) answer differently, on purpose: `triggerResponseSchema` (`success`, `id`, `status`, and the run's `output` and a failed step's `error`). Its caller is signed in and started the run herself, and every step of a run started by hand reads within what she may read, so its answer shows her nothing beyond her own reach.

**A synchronous run that outlasts its answer** is answered `202` with its run's id before the request deadline, and keeps its writes: see `US-AUTOMATIONS-TRIGGERS-WEBHOOK-ANSWER-BUDGET` (`webhook-answer-budget.md`, DEC-1794).

**Async mode (`respondImmediately: true`)**: the endpoint answers `202 Accepted` with `{ "id": "<id>", "runId": "<id>" }`, both the run's id, and nothing else, and the run continues in the background. A `response` config and a `webhook/response` action are ignored in this mode.

### Custom Response Configuration

The optional `response` property configures the HTTP response returned to the caller. This is only meaningful when `respondImmediately: false` (synchronous mode).

| Property  | Type   | Default | Description                                          |
| --------- | ------ | ------- | ---------------------------------------------------- |
| `status`  | number | 200     | HTTP status code (100-599)                           |
| `headers` | object | `{}`    | Additional response headers (key-value string pairs) |
| `body`    | any    | `{}`    | Response body — supports template expressions        |

Template expressions in `body` and `headers` can reference:

- `{{run.id}}` — Unique run ID for this execution
- `{{trigger.data.<property>}}` — Original trigger data

A header of the answer that cannot travel as one header line is left out: a name that is not a valid header name (a space, a colon, any character outside the header-name characters), or a value that, once its template is filled, holds a control character other than a tab, or any character above U+00FF (such as `€`). A tab inside a value is kept. The answer is sent with its status and body, and the server's log names the run and the header, never the value (DEC-1539 Amendments A3 and A4, `-047`, `-048`). The same holds for the headers of a `webhook/response` step. A function endpoint declaring a header name that is not a valid header name beside `path` is refused by `sovrium validate`, naming the header.

A `{{steps.<actionName>.*}}` path is not in their reach and renders empty: step data goes back through a `webhook/response` action, which wins when both are present. Setting `response.status` also keeps that status when a step fails, instead of the `500`.

When `respondImmediately: true`, the endpoint returns `202 Accepted` with `{ "id": "<id>", "runId": "<id>" }` regardless of the `response` config. The response config is ignored in this mode.

### Rate Limiting

The optional `rateLimit` property throttles requests per client IP:

| Property      | Type   | Default | Description                                |
| ------------- | ------ | ------- | ------------------------------------------ |
| `maxRequests` | number | —       | Maximum requests allowed within the window |
| `window`      | number | 60      | Time window in seconds                     |

When the rate limit is exceeded, the endpoint returns `429 Too Many Requests` with headers:

```
Retry-After: <seconds until window resets>
X-RateLimit-Limit: <maxRequests>
X-RateLimit-Remaining: 0
X-RateLimit-Reset: <UTC epoch seconds when window resets>
```

If `rateLimit` is omitted, a webhook without `auth` is held to a default budget of 120 requests per 60 seconds per client address, since anyone can call it and each call starts a run and keeps a row of history: the 121st call within the window answers `429` with `Retry-After` and starts no run. A declared `rateLimit` replaces that budget, higher or lower; a webhook with `auth` has no budget unless it declares one.

### What a run keeps, and how many wait

A run executes with the whole body it was sent (up to the 1 MiB every API route accepts), but its history keeps at most 64 KiB of it: past that, the run's stored trigger data holds `{ "truncated": true, "bytes": <size of the body's JSON> }` in place of `body`. At most 100 runs of one automation wait for a free slot (`concurrency.limit`); a webhook call past that answers `503` with `Retry-After` and records no run. Run history itself is kept ninety days unless `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` sets another window (see the runs API story).

### Error Responses

| Scenario                    | Status | Body                                                     |
| --------------------------- | ------ | -------------------------------------------------------- |
| Auth failed (any method)    | 401    | `{ "error": "unauthorized" }`                            |
| Method not allowed          | 405    | `{ "error": "method_not_allowed", "allowed": ["POST"] }` |
| Request validation failed   | 400    | `{ "error": "validation_failed", "details": [...] }`     |
| Rate limit exceeded         | 429    | `{ "error": "rate_limit_exceeded" }`                     |
| Automation disabled         | 404    | Standard 404 (no information leakage)                    |
| Execution error (sync mode) | 500    | `{ "id": "<id>", "status": "failed" }`                   |

All error responses use `Content-Type: application/json`.

### Function endpoints (`path`)

A webhook that declares `path` is a function endpoint: an address of the app's own, under `/fn/`, answered by the automation's steps (a `code/runTypescript` step computes, a `webhook/response` step answers). It is served at `/fn/<path>` and nowhere else; its `/api/automations/<name>/webhook` address does not exist.

```yaml
automations:
  - name: quote-price
    trigger:
      type: webhook
      method: POST
      path: quotes/price
      auth:
        type: public
      cors:
        origins:
          - https://shop.example.com
    actions:
      - name: price
        type: code
        operator: runTypescript
        props:
          inputData:
            kg: '{{trigger.data.body.weightKg}}'
          code: |
            async function execute(context: CodeContext) {
              return { total: Number(context.inputData['kg']) * 2.5 }
            }
      - name: answer
        type: webhook
        operator: response
        props:
          status: 200
          body:
            total: '{{price.total}}'
```

| Rule                  | What holds                                                                                                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `path`                | One to eight lowercase segments of letters, digits and `-`, separated by `/`; unique across the app; a page at `/fn` or under `/fn/` is refused beside it                                                                    |
| `auth`                | Must be written. `public` (accepted only beside `path`) admits any caller, under the no-auth budget of 120 calls a minute per address unless `rateLimit` says otherwise; any other type works as on a webhook without `path` |
| `cors.origins`        | The origins a browser may call from (`https://…`, or `http://localhost` / `http://127.0.0.1` with a port). None declared, no `Access-Control-Allow-Origin` is sent. `*` only beside `public`                                 |
| Headers of the answer | `Set-Cookie`, `Access-Control-*`, `Strict-Transport-Security`, `Content-Security-Policy` and `X-Frame-Options` are the engine's; declaring one is refused by `sovrium validate`                                              |
| Limits                | A body over 1 MB is answered `413` and starts no run; a run still going after 30 seconds is cancelled and answered `504`                                                                                                     |
| Not beside `path`     | `respondImmediately`, `protocol` and `verification`: a function answers its caller                                                                                                                                           |

A caller the authentication does not admit is answered `404` (a wrong shared secret `401`), and no run starts. The run executes in the web process that received the request and is never queued. A `public` endpoint answers without a session, so it is listed among the app's no-auth doors.

Who may reach a function endpoint (the cross-site guard, the session cookie's reach, the headers the engine answers itself, the runs held at once) continues in `US-AUTOMATIONS-TRIGGERS-WEBHOOK-FUNCTION` (`webhook-function.md`).

**Unit contracts**:

- **Never queued.** With process roles, a function endpoint's run starts and finishes in the web process that received the request, never in a worker.
- **The no-auth door census.** Every `public` function endpoint of an app is listed by the census of routes that answer without a session, and the census fails on one it does not list.

### Acceptance Criteria

| Spec ID                                                    | Criterion                                                                                                                                                                                                                                                                                                                                   | Status |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-001                         | Webhook trigger exposes endpoint at `/api/automations/{name}/webhook`                                                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-002                         | Webhook trigger supports `method` config (single string or array of methods)                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-003                         | Webhook trigger `respondImmediately: true` returns 202 Accepted without waiting                                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-004                         | Webhook trigger `respondImmediately: false` waits for actions and returns response                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-005                         | Webhook auth type `hmac` validates HMAC signature of raw body against header                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-006                         | Webhook auth type `apiKey` validates header value against configured key                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-007                         | Webhook auth type `bearer` validates Authorization Bearer header against token                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-008                         | Webhook auth type `basic` validates Authorization Basic header credentials                                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-009                         | Webhook auth type `none` allows unauthenticated access                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-010                         | Webhook trigger returns 401 for failed authentication (constant-time comparison)                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-011                         | Webhook trigger returns 405 for disallowed HTTP methods                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-012                         | Webhook `requestSchema` validates body and returns 400 on failure                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-013                         | Webhook `querySchema` validates query parameters and returns 400 on failure                                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-014                         | Webhook `response` config customizes status code, headers, and body                                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-015                         | Webhook response body supports template expressions (run.id, trigger.data)                                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-016                         | Webhook `rateLimit` enforces per-IP request throttling with 429 response                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-017                         | Webhook trigger provides data context (method, headers, body, query, path, ip)                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-018                         | Disabled automation webhook returns 404 (no information leakage)                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-019                         | HMAC auth supports configurable algorithm (sha1, sha256, sha512) and prefix                                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-020                         | Auth secrets use `$env.VAR` syntax and are never exposed in logs or responses                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SYNC-DISPATCH-ERROR-LOG-001 | Synchronous webhook dispatch (`respondImmediately: false`) whose action throws persists the error on `system.automation_runs.error` and the failing step's `system.automation_run_steps.error`, marks both `status = 'failed'`, and surfaces a non-2xx HTTP status to the caller (never a 200)                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-021                         | The default synchronous response of a run whose last step reads a record carries the run id and status only                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-022                         | The default synchronous response of a run whose last step is an AI agent carries the run id and status only                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-023                         | A webhook/response action answers the caller with exactly the status, headers and body it declares                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-024                         | A webhook whose expected credential resolves to an empty value refuses an empty or absent credential, for bearer, API key, basic, HMAC and the verify token                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-025                         | A webhook credential written around a variable that resolves to empty refuses a caller presenting the bare literal, for every auth scheme and the verify token                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-026                         | A run records each credential header of the request that started it (cookie, authorization, the header the webhook names for its key) as `***`, so a step reading it gets the marker                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-027                         | No read of a webhook run, in the console or the runs API, returns a credential header value; the other headers stay readable                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-028                         | A `GET` webhook answered by `webhook/response` carries the same `ETag` for the same answer, and a caller sending that tag back in `If-None-Match` gets `304` with no body                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-029                         | Once what a `GET` webhook answers changes, its `ETag` changes and a caller sending the old tag gets `200` with the new answer                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-030                         | The `304` of a `GET` webhook repeats the `Vary` its answer declares (alongside any `Accept-Encoding` the engine adds), its `Cache-Control` and its `ETag`                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-031                         | `sovrium validate` accepts a `session` webhook whose answer declares `Cache-Control` with `public` or `s-maxage`, in a `webhook/response` step or in the trigger's `response`, in any letter case, and prints a warning naming the automation and the header; `private`, no `Cache-Control`, or a webhook that is not `session` prints none | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-032                         | A webhook without `auth` and without `rateLimit` answers `429` with `Retry-After` from the 121st call of one address within a minute and starts no run for it; a declared `rateLimit` replaces that budget, and a webhook with `auth` has none                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-033                         | A run started by a body larger than 64 KiB runs with the whole body, while its history keeps `{ "truncated": true, "bytes": <size> }` in place of the body; a smaller body is kept whole                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-034                         | With 100 runs of an automation already waiting for a slot, one more webhook call answers `503` with `Retry-After` and records no run                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-035                         | A form-encoded body (`application/x-www-form-urlencoded`, with or without a `charset`) arrives in `trigger.data.body` as its decoded fields, a repeated field as the list of its values                                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-036                         | A body that is neither JSON nor form-encoded arrives in `trigger.data.body` as its raw text, while a JSON body arrives parsed                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-037                         | An `hmac`-signed form-encoded body is verified over the bytes sent, its fields reach the run, and another body under the same signature answers `401` and starts nothing                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-038                         | While a run of a `minimal` or `none` trigger is under way, its row holds no request body, nor after the server is stopped mid-run and started again; a `full` trigger's row keeps it                                                                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-039                         | A run of a `minimal` trigger that paused on an approval resumes with the body it was started with, and its row holds no body once it is under way again                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-040                         | A `multipart/form-data` body arrives in `trigger.data.body` as its text parts, a repeated part as the list of its values and a file part as its name, type and size (never its bytes); a `requestSchema` validates those fields                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-041                         | A webhook declaring `path` answers a signed-in caller at `/fn/<path>` with what its code step computed, and its `/api/automations/<name>/webhook` address answers 404                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-042                         | An anonymous caller of a `session` function endpoint is answered 404 and starts no run, while a `public` one answers an anonymous caller                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-043                         | `sovrium validate` refuses a function endpoint without `auth`, two automations declaring one `path`, an answer header the engine owns, and `respondImmediately` beside `path`, naming each                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-044                         | A function endpoint answers a browser's preflight from a declared origin with that origin, and one from any other origin with no `Access-Control-Allow-Origin`                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-045                         | A function endpoint answers a body over 1 MB with 413 and starts no run, while a body under it runs                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-046                         | A function endpoint whose run is still going after 30 seconds answers 504, and the run ends cancelled                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-047                         | A webhook answer header whose filled template holds a line break is left out of the answer, which keeps its status and body as JSON                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-048                         | A webhook answer header whose filled value holds a character above U+00FF is left out of the answer, which keeps its status and body, while a value holding a tab is kept                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-049                         | A public function endpoint whose request body never finishes arriving is answered within the API deadline and its connection closed, and starts no run                                                                                                                                                                                      | ✅     |

### Conditional `GET` (`ETag`, `If-None-Match`)

A pull-style endpoint — a fleet node pulling its desired state, a device pulling its configuration — answers the same body almost every time. A `GET` webhook whose answer a `webhook/response` step (or the trigger's `response`) declares, with a `2xx` status, carries a weak `ETag` computed over the rendered answer, and `Cache-Control: private, no-cache` unless the answer declares its own (DEC-878). A caller sending the tag back in `If-None-Match` is answered `304 Not Modified` with no body while the answer is unchanged; once what the answer reads changes, the tag changes and the full `200` comes back (WEBHOOK-028, -029). The `304` repeats the `Vary`, `Cache-Control`, `Expires` and `Content-Location` the `200` would carry, so a cache keys and expires it the same way (WEBHOOK-030). An answer the engine could compress also names `Accept-Encoding` in its `Vary`, beside the tokens the answer declares; the `304` names it too (ADMIN-ECO-PAGE-WEIGHT-015). `HEAD` is not a webhook method: it is answered `405` and runs nothing. The default `{ id, status }` answer and a `POST` carry no tag, and an answer that can carry a revealed write-only value keeps `no-store` and no tag.

An answer behind `auth: { type: session }` is computed for the caller who asked, so declaring `Cache-Control: public` (or `s-maxage`) on it invites a shared cache or CDN in front of the instance to store one person's answer and serve it to the next. `sovrium validate` (and `sovrium start`) accept such a config, because an operator may truly serve a caller-independent answer behind sign-in, but print a warning naming the automation and the header and recommending `private` (WEBHOOK-031, DEC-893). The check reads the headers of every `webhook/response` step and the trigger's `response.headers`, matches the directive in any letter case, and stays silent for a webhook that is not `session`.

The run still runs on every pull: the answer is rendered from what the steps read, so the engine cannot know it is unchanged before running. Paired with `history: none`, an unchanged pull leaves no run row.

### Competitive Analysis

| Platform         | Auth Methods                                 | Custom URL                        | Request Validation | Custom Response                  | Rate Limiting  |
| ---------------- | -------------------------------------------- | --------------------------------- | ------------------ | -------------------------------- | -------------- |
| **n8n**          | Basic, Header, Bearer, JWT, HMAC (community) | Auto-generated                    | Via workflow nodes | Via Respond node                 | IP whitelist   |
| **Zapier**       | None (URL obscurity only) — custom needs dev | Auto-generated                    | No                 | No                               | Platform-level |
| **Make**         | Header-based (manual filter)                 | Auto-generated                    | Data structure     | Webhook Response                 | Platform-level |
| **Retool**       | API Key (X-Workflow-Api-Key header)          | Auto-generated                    | No                 | Workflow return                  | Not documented |
| **Pipedream**    | Custom token (Bearer), OAuth                 | Auto-generated                    | Custom code        | Full control                     | Platform-level |
| **Activepieces** | Header-based                                 | Auto-generated                    | No                 | No                               | Not documented |
| **Sovrium**      | HMAC, API key, Bearer, Basic, none           | `/api/automations/{name}/webhook` | JSON Schema        | Status + headers + body template | Per-endpoint   |

### Sovrium Advantages

- **Configuration-as-code**: All auth methods defined in YAML/TS config — no UI clicks required
- **Built-in JSON Schema validation**: Request body and query params validated before execution, reducing boilerplate "validate input" actions
- **Template-based responses**: Custom response bodies with template expressions, eliminating the need for separate "Respond" actions
- **Per-endpoint rate limiting**: Fine-grained throttling per webhook, not just platform-level limits
- **Deterministic URLs**: `/api/automations/{name}/webhook` — human-readable, predictable, version-controllable
- **Self-hosted**: All credentials stay on your infrastructure, no third-party token storage

### Inspiration Sources

- n8n Webhook node: Best-in-class auth method variety (Basic, Header, Bearer, JWT)
- Pipedream HTTP trigger: Custom token + full response control
- Retool Workflows: Simple API key header approach (`X-Workflow-Api-Key`)
- GitHub/Stripe/Shopify: HMAC signing patterns with platform-specific header/prefix conventions
- Make (Integromat): Request data structure validation before processing

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/webhook.ts`
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **Auth methods**: `src/domain/models/app/automations/trigger/webhook.ts` (`IncomingWebhookAuth`)
- **Related**: [../environment-variables.md](../environment-variables.md) — `$env.VAR` syntax for secrets
- **Related**: [../retry-and-failure.md](../retry-and-failure.md) — Error handling for failed executions
