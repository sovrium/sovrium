# Webhook Telemetry Ingest

> **Feature Area**: Automations - Triggers
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` (`protocol`, `items`, `auth.type: projectKey`, `auth.table`, `auth.keyField`, `auth.projectField`, `rateLimit.per`); wire model `src/domain/models/api/automations/ingest/sentry-envelope.ts`, `src/domain/models/api/automations/ingest/otlp-logs.ts`
> **E2E Specs**: `specs/automations/triggers/webhook-telemetry.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-447; ADR-042
> **Status**: `[x]` Complete

## US-AUTOMATIONS-TRIGGERS-WEBHOOK-TELEMETRY: Receive Errors, Transactions and Logs From Any Sentry or OpenTelemetry Client

**As a** developer who wants to collect the errors, performance transactions and logs of the apps I run,
**I want to** declare that a webhook trigger speaks a telemetry protocol, and authenticate each sender by a key stored in one of my tables,
**so that** an unmodified Sentry-compatible SDK or OTLP/HTTP exporter can report straight into my app, and each report starts an automation that already knows which project sent it.

### Overview

A webhook trigger answers at `/api/automations/{name}/webhook`, reads a JSON body, and checks a secret shared with one sender. A telemetry client fits none of that: a Sentry-compatible SDK posts an NDJSON **envelope** to `/api/<project>/envelope/` with its key in `x-sentry-auth`, and an OTLP/HTTP exporter posts JSON to `/v1/logs` with the key in `Authorization`. Neither path, format nor credential can be configured on the client beyond a DSN or an endpoint and a header, so a receiver has to speak the protocol.

`protocol` makes a webhook trigger that receiver. The engine mounts the protocol's **standard paths** whenever at least one automation declares it, decodes the body once, and starts a run for every automation that declares the same protocol.

```yaml
tables:
  - id: 1
    name: apps
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: ingest_key, type: single-line-text }
  - id: 2
    name: issues_raw
    fields:
      - { id: 1, name: project, type: single-line-text }
      - { id: 2, name: title, type: single-line-text }
      - { id: 3, name: payload, type: json }
  - id: 3
    name: logs
    fields:
      - { id: 1, name: time, type: datetime }
      - { id: 2, name: severity, type: single-line-text }
      - { id: 3, name: body, type: long-text }
      - { id: 4, name: service, type: single-line-text }
      - { id: 5, name: attributes, type: json }
automations:
  - name: ingest-errors
    trigger:
      type: webhook
      method: POST
      protocol: sentry
      items: [event]
      auth: { type: projectKey, table: apps, keyField: ingest_key }
      rateLimit: { per: project, maxRequests: 600, windowSeconds: 60 }
    actions:
      - name: store
        type: record
        operator: create
        props:
          table: issues_raw
          data:
            project: '{{trigger.project.id}}'
            title: '{{trigger.data.title}}'
            payload: '{{json trigger.data}}'
  - name: ingest-logs
    trigger:
      type: webhook
      method: POST
      protocol: otlp-logs
      auth: { type: projectKey, table: apps, keyField: ingest_key }
    actions:
      - name: store
        type: record
        operator: batchCreate
        props: { table: logs, items: '{{trigger.data.records}}' }
```

An emitting app then points its standard variables at the receiver, with the key of its `apps` row and that row's id:

```bash
SENTRY_DSN=https://<ingest_key>@monitor.example.com/<apps row id>
OTEL_EXPORTER_OTLP_ENDPOINT=https://monitor.example.com
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <ingest_key>
```

#### What the engine mounts

| `protocol`  | Paths (always `POST`)                                    | Body                                                           | Key read from                                                       |
| ----------- | -------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| `sentry`    | `/api/<project>/envelope/` and `/api/<project>/envelope` | a Sentry envelope (NDJSON), plain, `gzip` or `deflate`         | `x-sentry-auth: Sentry …, sentry_key=<key>`, or `?sentry_key=<key>` |
| `otlp-logs` | `/v1/logs`                                               | OTLP/HTTP JSON `ExportLogsServiceRequest`, plain or compressed | `Authorization: Bearer <key>`                                       |

- **Both trailing-slash forms** of the Sentry path are served; SDKs send the slash, hand-written clients often do not.
- **`/v1/logs` stays at the root**, where every OTLP exporter appends it to the endpoint it is given. It is not under `/api/*`, so it gets the ingest guards below on purpose rather than the API's by accident.
- **OTLP traces and metrics are not received.** `/v1/traces` and `/v1/metrics` answer `404`, which an OTLP exporter treats as a refused batch. Performance data arrives as Sentry transactions instead.
- **A path no automation declares is not mounted**: an app declaring only `otlp-logs` answers `404` at `/api/<project>/envelope/`, exactly as an app declaring none.
- **The answer does not wait for the runs.** A request the engine accepts is answered `200` with `{}` as soon as the body is decoded and the runs are handed to the dispatcher; persistence, the run rows and every step happen after the answer.

#### Who is sending: `auth: { type: projectKey }`

| Property       | Meaning                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `table`        | The table holding one row per sender (a project, an app, a customer). Must exist.                                                      |
| `keyField`     | The field of that table holding each sender's key. Must exist. The presented key is looked up by equality.                             |
| `projectField` | Sentry only: the field the `<project>` path segment must match. Omitted, the segment must equal the row's `id`. Must exist when given. |

The key is read **before the body**, and the row it names is looked up before a single byte of the body is decompressed or parsed, so an unauthenticated flood never pays for decompression. A found row is cached in memory for 30 seconds; a key removed from the table therefore stops being accepted within 30 seconds.

A refused request costs as little as the engine can make it:

- **No key at all** is refused before anything is read from the database.
- **An unknown key is remembered for 30 seconds too**, so repeating it is refused without reading the key table again. The memory holds a bounded number of keys and forgets the oldest first, so a flood presenting a new random key on every request cannot grow it. A key added to the table is therefore accepted within 30 seconds of its first refusal, rather than on its next request.
- **Which automations are paused is read only for a key that was accepted.** A refusal never reads it.

| Request                                                                                                        | Answer                                       |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| No key, a key no row holds, or a Sentry key whose row does not match the `<project>` segment                   | `401`, the same body for all three, no run   |
| A valid key with a malformed envelope, an envelope repeating an event or a transaction, or malformed OTLP JSON | `400`, no run                                |
| A valid key with a body larger than `API_BODY_LIMIT_BYTES` (25 MiB by default)                                 | `413`, no run                                |
| A valid key with a `Content-Encoding` other than `gzip`, `deflate` or `identity`                               | `415`, no run                                |
| A valid key past the budget (below)                                                                            | `429` with `Retry-After` in seconds, no run  |
| A refusal from an address past its refusal budget (below)                                                      | `429` with `Retry-After` in seconds, no run  |
| A valid key and a body the engine decodes                                                                      | `200` `{}`, one run per declaring automation |

`401` rather than `404`: the paths are a protocol's public, well-known endpoints, so hiding them hides nothing. What must not leak is **which keys and which projects exist**, and the three refusals answer identically for that reason.

`trigger.project` is the matched row, reduced to `id` and, when `projectField` is set, that field. The key never enters the run: it is not in `trigger.project`, not in `trigger.data`, and no request header or query parameter is recorded on a protocol run. Steps that need more of the row read it with `record/read` by `{{trigger.project.id}}`.

#### What a run receives: `trigger.data`

**`trigger.data` is the normalised item, and nothing else.** A protocol run has no `trigger.data.body`: `body` is the raw request of an ordinary webhook, and a protocol run never exposes the raw request, so `{{json trigger.data}}` holds the decoded item exactly once.

**Sentry: one run per item.** An envelope carries items; the run receives one decoded item, so a step can upsert the issue it belongs to without a loop. Items other than `event` and `transaction` (attachments, sessions, client reports) are skipped, length-delimited or not. `items` narrows which kinds start a run for this automation (`[event, transaction]` when omitted), so an errors automation and a performance automation do not each pay a run for the other's items.

| `trigger.data.kind: event`              | From the client's event                                                                               |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `event_id`                              | as sent                                                                                               |
| `timestamp`                             | ISO 8601, whether the client sent epoch seconds or a date string                                      |
| `level`                                 | as sent (`fatal`, `error`, `warning`, `info`, `debug`); `error` when absent                           |
| `platform`                              | as sent                                                                                               |
| `title`                                 | `Type: value` of the outermost exception; the message when there is no exception                      |
| `culprit`                               | the crash-site application frame of the outermost exception, `<filename> in <function>`               |
| `message`                               | the formatted message, when the client sent one                                                       |
| `exception`                             | the chain, oldest first: `[{ type, value, frames: [{ filename, function, lineno, colno, in_app }] }]` |
| `release`, `environment`, `server_name` | as sent                                                                                               |
| `request`                               | `{ method, url, headers }` as sent (a well-behaved client has already scrubbed it)                    |
| `tags`                                  | an object of strings, whether the client sent an object or a list of pairs                            |

A frame's `filename` is kept **relative to the application's source root**: a path containing `/src/` is cut to start at `src/`, a dependency's path containing `/node_modules/` is cut to start at `node_modules/`, and a `file://` prefix is dropped, so the same line reported by two hosts groups as one and no frame carries the absolute checkout path of the host that sent it.

| `trigger.data.kind: transaction`                | From the client's transaction                                                                                           |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `event_id`, `name`                              | `name` is the transaction name (`GET /api/tables/:id/records`)                                                          |
| `op`, `status`                                  | from `contexts.trace`                                                                                                   |
| `http_status`                                   | the `http.status_code` tag as a number, when present                                                                    |
| `start`, `end`, `duration_ms`                   | ISO 8601 and milliseconds                                                                                               |
| `db_queries`                                    | the `db.queries` measurement, when present                                                                              |
| `trace_id`, `span_id`                           | from `contexts.trace`                                                                                                   |
| `spans`                                         | the spans the client sent (already sampled), each `{ span_id, op, description, start, end, duration_ms, status, data }` |
| `release`, `environment`, `server_name`, `tags` | as for an event                                                                                                         |

**OTLP logs: one run per request.** A batch is the protocol's unit and a log line is too small to deserve a run, so the run receives every record of the request at once, flattened across resources and scopes, ready for `record/batchCreate`:

`trigger.data.records = [{ time, severity, body, attributes, service, environment, trace_id, span_id }]` — `time` in ISO 8601 (from `timeUnixNano`, else `observedTimeUnixNano`), `severity` upper-case (`severityText`, else derived from `severityNumber`), `body` as a string, `attributes` as an object of the record's own attributes, `service` and `environment` from the resource's `service.name` and `deployment.environment`.

#### Budget: `rateLimit.per`

`rateLimit.per` says what is counted: `ip` counts requests per client address, as on every webhook; `project` counts them per matched row and needs `projectKey`. On a protocol trigger `per` defaults to `project`.

Protocol routes are **outside the instance-wide per-address ceiling** (`API_IP_RATE_LIMIT`). Every app on a shared host leaves through one address, so that ceiling would mute a whole host's telemetry at once, and a Sentry-compatible client mutes **all** of its reporting for the `Retry-After` window it is given. Instead, each project has its own budget: the declared `rateLimit`, or 1200 requests per 60 seconds when none is declared. When several automations declare the same protocol, the strictest budget among them applies, counted once per request.

**Requests no key admits have a budget of their own, per address: 60 a minute.** It counts requests with no key and requests whose key no row holds. Past 60 in a minute from one address, every further such request from it is answered `429` with `Retry-After` instead of `401`, until the minute frees. Nothing else is counted:

- **A key the receiver has found in the key table in the last ten minutes is never counted and never refused by it**, from whatever address it comes — even sent to another project's Sentry path, which is still the plain `401`. A misconfigured app sending a wrong key from a shared host's address therefore cannot mute the healthy apps beside it.
- **A key the receiver has not found in the last ten minutes, arriving from an address past its refusal budget, is answered `429` without being looked up.** That is what bounds the database reads of a flood presenting a new key on every request. The cost falls on a sender that is brand new and shares its address with the flood: its first reports are deferred by at most one minute, which a Sentry or OpenTelemetry client absorbs by retrying after `Retry-After`.

The number is fixed: a healthy sender is never refused, so any refusal budget above zero only bounds a misconfiguration or an attack.

#### The receiver never reports itself

An app may send its own telemetry to its own receiver. Without care that loops: serving an ingest request produces a transaction, which is ingested, which produces a transaction. So **a request served on a protocol route is never reported**: it emits no transaction, and an error raised while serving it is written to the server log and never sent to the app's own `SENTRY_DSN`. Requests on every other route are reported. The automations a protocol request starts run after the answer, outside the request, and their failures are reported like any run's.

#### Refused when the configuration loads

`sovrium validate` and `sovrium start` refuse, naming the automation and the property:

- a `projectKey` whose `table` is not a table of the app, or whose `keyField` or `projectField` is not a field of that table;
- a `protocol` without `auth.type: projectKey`, and `projectKey` without a `protocol`;
- `rateLimit.per: project` without `projectKey`; `items` on a protocol other than `sentry`; `projectField` on `otlp-logs`;
- beside a `protocol`: `respondImmediately`, `response`, `requestSchema`, `querySchema`, `deduplicationKey` or `verification` (the protocol fixes its own answer and body), or a `method` other than `POST`.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                | Status |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-001          | An error reported by a Sentry-compatible client starts the automation with the normalised event, no raw body beside it, and the project that sent it                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-002          | A sampled transaction starts the automation with its name, status, duration, query count and trace ids                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-003          | An envelope is accepted with and without the trailing slash, with and without item lengths, and items that are not events or transactions are skipped                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-004          | A gzip or deflate envelope is decoded, and an unsupported content encoding is answered 415 with no run                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-005          | A key in the `sentry_key` query parameter is accepted, and the run names the project by id without ever holding the key                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-006          | A missing key, an unknown key and the key of another project are answered the same 401 before the body is read, with no run                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-007          | With a valid key, a malformed envelope or one repeating an event or a transaction is answered 400 and a body over the API limit 413, with no run                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-008          | With `projectField`, the project segment of the path is matched against that field rather than the row id                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-009          | Every automation declaring the protocol runs for an item, except one whose `items` leaves that kind out                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-010          | The client is answered before the automation finishes                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-011          | Logs exported by an OpenTelemetry client with a bearer key start one run holding every record of the batch, normalised                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-012          | An OTLP request without a valid bearer key is answered 401, and traces, metrics and the path of an undeclared protocol answer 404                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-013          | Past its budget a project is answered 429 with Retry-After while another project is still accepted, and the per-address API ceiling does not count ingest                                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-014          | An app reporting to its own receiver stores its error once and no transaction of the ingest route, and the count stays still                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-015          | A failure while serving an ingest request is never reported to the DSN of the app itself, while a failure on another route is                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-016          | `validate` refuses a project key naming a table, a key field or a project field that does not exist                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-017          | `validate` refuses a protocol without a project key, a project key without a protocol, and a protocol beside a property it fixes itself                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-018          | Past 60 requests a minute with no key or an unknown key, an address is answered 429 for them, while a key the table holds is never counted nor refused by that budget                                    | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-019          | A request with no key is refused before any database read, and no refusal reads the paused automations, which only an accepted key does                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-020          | An unknown key is remembered for 30 seconds, so repeating it is refused without reading the key table again                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-021          | An envelope, compressed or not, and a batch of logs made of long lists of objects keyed by high whole numbers alone are answered `413` with no run, while the same list keyed by order numbers is stored | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-REGRESSION   | The errors, transactions and logs of a project reach its automations from unmodified clients, keyed, bounded and without feeding back on themselves                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-REGRESSION-2 | A flood of refused requests costs no database read once seen, and is answered 429 past its budget without ever muting an accepted sender on the same address                                             | ✅     |

### E2E Spec File

- `specs/automations/triggers/webhook-telemetry.spec.ts` — `-001`, `-002`, `-011` drive a real Sovrium server as the client (its `SENTRY_DSN` and `OTEL_EXPORTER_OTLP_*` pointed at the receiver), so the receiver is proven against the bytes an emitter actually sends; the others post hand-built envelopes shaped like other SDKs' (a Python client's `warning` event with a date-string timestamp), to prove the receiver is not tuned to one client.
- The emitter's wire types derive from the shared wire model; `specs/cli/observability/` covers its output.

### Competitive Notes

- **Sentry / Relay** accept envelopes at `/api/<project>/envelope/`, authenticate the DSN public key from `x-sentry-auth` or `?sentry_key=`, accept `gzip`/`deflate`/`br`, answer `429` with `Retry-After` per project, and ignore unknown keys and item types. Sovrium matches all of it except `br` (refused `415`).
- **GlitchTip** speaks the same envelope protocol with a lax decoder (unknown fields dropped), and receives OTLP logs at `/v1/logs` with a bearer token, but `404`s OTLP traces and metrics — the same scope chosen here.
- **OpenTelemetry Collector (OTLP/HTTP)** answers `200 {}` for a full success, `400` for a malformed request and `429`/`503` with `Retry-After` for back-pressure; JSON uses lower-camel field names and string-encoded 64-bit integers, both accepted.
- Where Sovrium differs: there is no fixed monitoring product. The protocol ends at `trigger.data`; what is stored, grouped, alerted on or shown is the app's own tables, automations and pages.

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` — `protocol`, `items`, `auth.type: projectKey` with `table` / `keyField` / `projectField`, `rateLimit.per`.
- **Load-time checks**: `src/domain/models/app/automations/trigger/webhook-telemetry-validation.ts` — the per-trigger rules (wired in `automation.ts`) and the table and field references (wired in `app.ts`).
- **Wire model**: `src/domain/models/api/automations/ingest/sentry-envelope.ts` (the lax ingest schemas a receiver decodes, the emitter's stricter schemas, the normalised `trigger.data` of an event and a transaction) and `src/domain/models/api/automations/ingest/otlp-logs.ts` (the lax `ExportLogsServiceRequest` and the normalised records). `src/infrastructure/telemetry/sentry-envelope.ts` imports its five payload types from there.
- **Runtime**: the protocol routes (`src/presentation/api/automations/telemetry-ingest-routes.ts`, chained from `routes.ts`), mounted when an automation declares the protocol and kept outside the per-address ceiling; a telemetry handler beside `webhook-handler.ts` that resolves the project (copying the asynchronous `session` caller pattern of `webhook-caller.ts`, with the 30-second cache), reads and decompresses the body after authentication, parses once, fans out, and answers before dispatch; the per-project budget in `webhook-rate-limit.ts`; `trigger.project` in `resolve-trigger-data.ts` (top-level, never under `trigger.data`); the ingest flag on the request, read by the trace middleware, the server's error boundary and the `logError` sink.
- **Related**: [observability export](../../infrastructure/observability.md) is the sending side of the same protocols.
