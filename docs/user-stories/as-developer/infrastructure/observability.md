# Observability Export

> **Feature Area**: Infrastructure - Observability Export
> **Schema**: `src/domain/models/process-env/telemetry/telemetry.ts` (`parseTelemetryConfig`, `isErrorReportingEnabled`, `isLogExportEnabled`, `isPerformanceEnabled`), `src/domain/models/process-env/telemetry/sentry-dsn.ts` (`parseSentryDsn`)
> **E2E Specs**: `specs/cli/observability/`

---

## Overview

Sovrium's engine ships with a **built-in, env-gated, default-off observability export**. An
operator points a handful of standard environment variables at any Sentry-protocol / OTLP-compatible
backend — any Sentry-compatible error backend and any OTLP/HTTP JSON log backend, a Sovrium app that
receives telemetry on a webhook trigger included; the feature is backend-agnostic — and the engine
begins emitting five independent signals:

1. **Error reporting** — unhandled server errors, `logError`-with-cause calls, and process-level
   `uncaughtException` / `unhandledRejection` become Sentry-protocol **envelopes** POSTed to the
   DSN endpoint.
2. **Log export** — `Logger`-service lines are exported as OTLP-HTTP **log records** to
   `<endpoint>/v1/logs`, in addition to (never instead of) stdout.
3. **Performance transactions** — sampled HTTP requests emit Sentry **transaction** envelopes that
   feed the backend's performance view.
4. **OTel traces** — each HTTP request becomes a **root span**
   (`http.server …`, carrying `{method, route, request.id}`) with **child spans** on the use-case
   seams it touches (page/SSR render, DB query, automation run, AI call), PUSHed as OTLP-HTTP spans to
   `<endpoint>/v1/traces`. Because a log emitted inside a span carries that span's `traceId`, logs
   **auto-correlate** to their trace — the correlation error reports alone never gave. Armed by an
   **explicit** `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (a documented deviation from logs/metrics — see
   the TRACING story), with sampling as an operator-controlled ecoconception volume lever.
5. **Metrics export** — the `Metric` registry (HTTP-server request
   counters/histograms, DB/automation/AI instruments, plus the free Effect runtime/fiber metrics) is
   **pushed** as OTLP-HTTP **metric datapoints** to `<endpoint>/v1/metrics` on a polling interval —
   an OTLP push over the shared observability runtime. The same registry can also be **scraped**:
   with `SOVRIUM_METRICS_TOKEN` set, `GET /api/metrics` serves it in the Prometheus text format to a
   request carrying that token, and answers 404 to every other request (DEC-1561, the METRICS-SCRAPE
   story). Push and scrape are independent; both are off by default.

**Sovereignty default preserved.** Every signal is **off** unless its gate variable is set — exactly
like `DATABASE_URL`, `STORAGE_PROVIDER`, and `AI_PROVIDER`. A fresh self-hoster who sets nothing gets
zero outbound telemetry and zero behavior change. Telemetry is **operator infrastructure**: it lives
only in the environment, never in the app schema (there is no `app.telemetry.*` field; see
[ADR-013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) and DEC-066).

**Secrets never touch stdout.** The DSN key and OTLP header values are used to send telemetry but are
never printed. The startup banner names the destination **host only**. When a signal is disabled
there is **no banner line** — opt-in absence is silence, not a warning.

**Console stays byte-identical.** Log export is a _dual-write_: the same line is still written to
stdout in the existing console format. The startup-banner and log-format contract in
`specs/cli/server-logging/` must remain green whether telemetry is on or off.

**Malformed = fail loud; unset = silent.** A set-but-malformed value (bad DSN grammar, a sample rate
outside `(0,1]`) aborts boot with an actionable message naming the variable. An unset variable is
silently off.

**The receiving side is a Sovrium app too.** Everything above is the _sending_ side. A Sovrium app can
also _receive_ these signals: a webhook trigger declaring `protocol: sentry` or `protocol: otlp-logs`
serves the standard envelope and `/v1/logs` paths, authenticates each sender by a key stored in one of
the app's tables, and hands every decoded event, transaction or log batch to an automation
([webhook telemetry ingest](../automations/triggers/webhook-telemetry.md),
`US-AUTOMATIONS-TRIGGERS-WEBHOOK-TELEMETRY`). The two sides share one wire model
(`src/domain/models/api/automations/ingest/sentry-envelope.ts`): the emitter's payload types derive from the
schemas the receiver decodes, so neither can drift from the other. A receiver never reports the
requests it serves, so an app may send its own telemetry to itself without a feedback loop.

### Target Output — startup banner

When one or more signals are enabled, the Vite-style startup banner gains a `✓ Telemetry:` line per
active signal, naming the destination host only:

```
  Sovrium v0.18.0

  ✓ CSS compiled (12 KB)
  ✓ Database: SQLite (./.sovrium/database.db)
  ✓ Telemetry: errors → monitor.example.com
  ✓ Telemetry: logs → monitor.example.com (OTLP)
  ✓ Telemetry: performance → monitor.example.com (10% sampled)
  ✓ Server ready in 421ms

  → http://localhost:3000
```

When telemetry is disabled (the default), **no `Telemetry:` line appears** in the banner.

### Environment variable contract

All variables are operator infrastructure (env only, never schema). Standard ecosystem names are used
so the feature is drop-in for any Sentry/OTLP backend.

| Variable                              | Gate for                             | Default / unset behavior               | Notes                                                                                                                                                                                                                                       |
| ------------------------------------- | ------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SENTRY_DSN`                          | Error reporting; performance         | unset → off                            | `<scheme>://<key>@<host>[:port]/<project_id>`. Malformed → boot fails loudly.                                                                                                                                                               |
| `SENTRY_ENVIRONMENT`                  | Event `environment` field            | falls back to `NODE_ENV`               | Free-form (e.g. `production`, `staging`).                                                                                                                                                                                                   |
| `SENTRY_TRACES_SAMPLE_RATE`           | Performance transactions             | unset/`0` → off                        | Float in `(0,1]` arms sampled transactions. Out-of-range → boot fails loudly.                                                                                                                                                               |
| `SENTRY_DEDUP_WINDOW_MS`              | Error-report dedup window            | unset → `60000` (60 s)                 | Milliseconds an identical failure (same object, or same `name:message:first-frame`) is collapsed into its first report. Missing / non-numeric / non-positive → default. Tuning only — never a gate.                                         |
| `OTEL_EXPORTER_OTLP_ENDPOINT`         | Log export (base)                    | unset → off                            | Base endpoint; the spec-standard `/v1/logs` path is appended.                                                                                                                                                                               |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`    | Log export (override)                | unset → falls back to base endpoint    | Full logs URL, used **verbatim** (no `/v1/logs` append).                                                                                                                                                                                    |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`  | OTel traces (gate)                   | unset → off                            | **Explicit** endpoint required to arm traces — the base endpoint alone does not (documented deviation; see the TRACING story). Spans PUSHed to `<endpoint>/v1/traces` **if the backend mounts that route** — one that does not answers 404. |
| `OTEL_TRACES_SAMPLER`                 | Trace sampler                        | `parentbased_traceidratio`             | OTel-standard sampler name. `always_on` captures every request (the E2E spec uses it for determinism); `always_off` disables sampling while the endpoint stays set.                                                                         |
| `OTEL_TRACES_SAMPLER_ARG`             | Trace sample ratio — eco lever       | armed → low default (e.g. `0.1`)       | Float in `[0,1]`; the fraction of requests sampled when the sampler is ratio-based. The ecoconception volume lever (env, never schema — ADR-013). Out-of-range → boot fails loudly.                                                         |
| `OTEL_BSP_SCHEDULE_DELAY`             | Span-batch flush interval (optional) | unset → OtlpTracer default `5000` (ms) | Milliseconds between span-batch flushes to `/v1/traces` (maps to `OtlpTracer.layer({ exportInterval })`). A short value lets the E2E spec observe an export within its wait window.                                                         |
| `OTEL_EXPORTER_OTLP_HEADERS`          | OTLP auth/routing headers            | unset → no extra headers               | `k=v,k2=v2`; values are secret and never printed to stdout.                                                                                                                                                                                 |
| `OTEL_SERVICE_NAME`                   | OTLP `service.name` resource         | falls back to app name, then `sovrium` | Identifies the emitting instance in the backend.                                                                                                                                                                                            |
| `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | Metrics export (gate)                | unset → off                            | Full metrics URL, used **verbatim** (no `/v1/metrics` append). **Explicit** endpoint required to arm metrics — the base `OTEL_EXPORTER_OTLP_ENDPOINT` alone does not (DEC-111, breaking).                                                   |
| `OTEL_METRIC_EXPORT_INTERVAL`         | Metrics poll interval                | unset → default `10000` (ms)           | Milliseconds between `Metric`-registry snapshots pushed to `/v1/metrics`. Maps to `OtlpMetrics.layer({ exportInterval })`.                                                                                                                  |
| `SOVRIUM_METRICS_TOKEN`               | Metrics scrape endpoint (gate)       | unset → off, `/api/metrics` is 404     | At least 32 characters, no whitespace; shorter or spaced → boot fails loudly, naming the variable but never the value. A scraper sends it as `Authorization: Bearer <token>`. Independent of the OTLP metrics push (DEC-1561).              |

---

## US-INFRASTRUCTURE-OBSERVABILITY-ERROR-REPORTING: Unhandled server errors are reported to a Sentry-protocol backend when a DSN is set

**As a** developer operating a deployed Sovrium app,
**I want to** have unhandled server errors captured with stack traces and request context and sent to
my Sentry-protocol backend the moment `SENTRY_DSN` is set — with cookies and authorization headers
scrubbed, and with reporting that can never crash or slow the request it observes —
**so that** I get actionable crash visibility in production without adding a heavy SDK, leaking
secrets, or risking that the telemetry itself takes the app down.

### How It Works

With `SENTRY_DSN` set, the engine registers a reporter at the server's existing `.onError` boundary
(and on `logError`-with-`Error`-cause calls and the process-level `uncaughtException` /
`unhandledRejection` handlers). Each captured error is serialized into a Sentry **envelope** — a
three-line NDJSON body (envelope header, item header, event payload) — and POSTed to the DSN's
`/api/<project_id>/envelope/` endpoint with an `X-Sentry-Auth` header derived from the DSN public
key. The event carries the release (`sovrium@<version>`), the environment, the server name, an
`exception.values[]` entry with the parsed V8 stack frames, and the request method/URL. Request
headers are copied through a strict **allowlist** — `cookie` and `authorization` are never included.
Delivery is fire-and-forget with a 3 s timeout and never throws, so a slow or dead collector cannot
block or fail the request being observed.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                  | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| OBS-ERROR-001                     | With `SENTRY_DSN` set, an unhandled server error POSTs a Sentry envelope to the DSN's `/api/<project_id>/envelope/` endpoint, with an `X-Sentry-Auth` header whose `sentry_key` equals the DSN public key                                                                                  | ✅     |
| OBS-ERROR-002                     | The envelope's event item (`type: "event"`) contains an `exception.values[]` entry with the error type/value and a parsed `stacktrace.frames` array                                                                                                                                        | ✅     |
| OBS-ERROR-003                     | The event carries `release` = `sovrium@<version>`, an `environment` (from `SENTRY_ENVIRONMENT`, else `NODE_ENV`), and a `server_name`                                                                                                                                                      | ✅     |
| OBS-ERROR-004                     | The event's request context includes the method and URL, but the `cookie` and `authorization` request headers are scrubbed and never appear in the payload                                                                                                                                 | ✅     |
| OBS-ERROR-005                     | Error reporting is fire-and-forget and non-fatal: the errored request still returns its normal 500 response and the server keeps serving subsequent requests                                                                                                                               | ✅     |
| OBS-ERROR-006                     | A recurring error **singleton** (the same object instance re-thrown on separate requests) is reported again once past the 60 s fingerprint dedup window. The double-report guard collapses one error across two boundaries; it does NOT blacklist an object for the whole process lifetime | ✅     |
| OBS-ERROR-007                     | A reported request failure carries a **request-scoped** stack, with at least one frame from Sovrium's own source (the boundary that captured it) and no CLI-boot frame (`src/cli/index.ts`), never a stack frozen at module-import time                                                    | ✅     |
| OBS-ERROR-008                     | The event's `request.url` keeps its path and every query-parameter **name**, but every query-parameter **value** is replaced with `[REDACTED]`, so a credential passed in a query string (`?token=…`, `?code=…`) never reaches the error store                                             | ✅     |
| OBS-ERROR-009                     | A **caller-fault** driver rejection answered `400` (a `CHECK` / FK / NOT NULL violation) is NOT reported to the error store; only a genuine server fault on the same server is                                                                                                             | ✅     |
| OBS-ERROR-010                     | A **4xx `HTTPException` raised at the HTTP boundary** (a `zValidator` rejecting a malformed JSON body) is answered `400` with the canonical API error envelope and is NOT reported to the error store; only a genuine `500` on the same server is                                          | ✅     |
| OBS-ERROR-011                     | A request the **idle guard** gives up on (answered `503`) is reported to the error store as one event naming its method and route, and saying the guard cut it, so a burst of slow requests is visible where an operator already looks                                                     | ✅     |
| OBS-ERROR-REGRESSION              | Full error-reporting workflow: envelope delivery + auth header, exception/stacktrace payload, release/environment metadata, header scrub, query-value redaction, fire-and-forget resilience, plus the recurring-singleton path (request-scoped stack + re-report past the dedup window)    | ✅     |
| OBS-ERROR-CALLER-FAULT-REGRESSION | Only operator faults reach the error store: a declined write and a malformed-JSON body are each answered `400` and filed nowhere, while a genuine `500` on the same server is filed                                                                                                        | [ ]    |

### Secrets never reach the error store

An error event is **persisted, indexed, and searchable** in the backend, and it outlives the request by however long the retention policy says. Anything copied into one must be assumed to live forever, so the request context is built from two deliberate reductions:

| Part of the request | Rule                                                                       | Why                                                                             |
| ------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Headers             | **Allowlist of names** — `user-agent`, `accept`, `content-type`, `referer` | The set of useful headers is small, closed, and known ahead of time             |
| Query string        | **Keep every name, redact every value** (`[REDACTED]`)                     | The set of parameter names is open and config-driven — no list can enumerate it |
| Body                | Never copied                                                               | Unbounded, and the likeliest place for user data                                |

The two rules differ because the surfaces differ, and the difference is the point. Headers can be allowlisted because a handful of them cover every debugging need and a new sensitive header is excluded _by omission_ — the failure mode is "we lost a useful header", never "we leaked a secret".

A query string cannot be allowlisted the same way: Sovrium's query surface is **config-driven** (records-API filters, per-app page params, arbitrary operator-defined links), so no fixed list of safe names exists to write down. That leaves two options, and only one is safe:

- **A denylist of sensitive names** (`token`, `code`, `key`, `secret`, …) is exactly the easy-to-forget pattern the header allowlist was built to avoid. The first parameter nobody thought of leaks silently, and nothing fails to tell you.
- **Unconditional value redaction** has no list to forget. Every value goes, including innocuous ones like `page=2`. Losing `page=2` costs nothing; the parameter's _presence_ is the diagnostic signal, not its value.

Names are kept because they are free of secrets and genuinely useful: knowing a `token` parameter was present — versus absent — is what separates "the customer clicked a malformed invitation link" from "the customer clicked a link with no token at all". Stripping the query string entirely would erase that distinction for nothing.

The credentials are real ones. `GET /accept-invitation` reads `c.req.query('token')` (`admin-invitation-routes.ts`), and both OAuth callbacks read `?code=` (`connections/routes.ts`, `admin/connection-action-routes.ts`) — a live credential in each case.

Performance transactions carry no query string: they are named from the route, not from the URL. Any telemetry that serializes a URL goes through the same redaction: the rule is about the _destination_ (a persisted error store), not about one call site.

### Recurring-singleton contract

Error reporting assumes errors are **constructed per failure** — one fresh object per request, carrying that request's stack. A dependency that raises a **module-level singleton** violates the assumption twice over, and `hono/timeout`'s default does exactly that: `defaultTimeoutException` is one `HTTPException(504)` built when the middleware module is imported, then re-thrown for every timeout in the process. Its `.stack` is frozen to the boot import graph, and its object identity is shared by every timeout for the process lifetime.

Two rules keep every occurrence visible in the backend:

1. **Raise a fresh error per failure.** `applyRequestGuards` passes a FACTORY — `timeout(ms, () => new HTTPException(504, { message: 'Gateway Timeout' }))` — never `timeout(ms)`'s shared default. Each timeout then has a request-scoped stack and a distinct identity. Any middleware adopted in future that raises a module-level singleton needs the same treatment.
2. **Keep every reporter guard TIME-scoped.** `isDuplicateObject` is a `WeakMap<object, timestamp>`, not a `WeakSet`: it collapses ONE error surfacing at TWO boundaries (`.onError` plus the `logError`-with-cause path) inside the same failure, then lets the object be reported again after `DEDUP_WINDOW_MS`. Identity is **not** a volume-control mechanism — that job belongs to the fingerprint window, the 30-events/minute cap, and the 429 mute, all of which bound reports over time rather than forever.

The two guards deliberately share one clock (`DEDUP_WINDOW_MS`): identity handles the exact double-boundary case, the fingerprint window handles distinct objects describing the same failure.

### What is worth paging an operator for (OBS-ERROR-009/010)

An error store is a **worklist**, not a log. Something arriving in it is a claim that a human should look. A request that Sovrium answered correctly is not such a claim, however loudly the underlying exception was thrown.

`classifyDriverFailure` (`domain/errors/driver-failure.ts`) is total over any thrown value and sorts driver failures into `constraint` / `caller-input` / `operator` / `application`; `sanitizeError` maps the first two to `400` and the others to `500`. The reporting sink reads the same classification.

The rule:

> A driver failure that Sovrium answers as **caller fault** is logged locally and never reported. A failure it answers as **operator fault** — including every unrecognised code — is reported.

Three properties make this safe to state at the sink rather than at each `logError` call site:

1. **One chokepoint.** `emitTelemetryLog` takes the decision; every caller inherits it, and no call site has to remember a policy.
2. **The classifier is total and fails toward reporting.** Its default arm is `operator`, so a code nobody has classified stays an alertable `500` and stays reported. Suppression is only ever granted to a class explicitly recognised as caller fault — silence is never the fallback.
3. **stdout is unaffected.** The local `[ERROR]` line and its full cause chain (`formatErrorChain`) still go to stderr/journald. Nothing is unobservable; it does not **page**.

**Why the spec carries a positive control.** OBS-ERROR-009 asserts an absence, and an absence is only evidence if the mechanism was armed. The spec therefore triggers a real `500` on the same server, after the declined write, and requires its envelope to arrive — so a server whose reporting silently never initialised fails the test instead of passing it. Reporting is fire-and-forget but the declined write is initiated strictly earlier, so its envelope would already be at the collector by the time the control's is.

#### The same rule at the HTTP boundary (OBS-ERROR-010)

The driver is not the only place a caller fault is raised. Hono's `zValidator` middleware answers an unparseable request body by throwing `HTTPException(400, 'Malformed JSON in request body')` **before the route handler runs** — a truncated beacon, a proxy that cut the stream, a bot probing an endpoint. The `400` is correct, and it is not an incident.

> An `HTTPException` whose status is **below 500** is a caller fault: answered, logged locally, never reported. One whose status is **500 or above** — `hono/timeout`'s `504` included, per OBS-ERROR-006/007 — is reported.

The HTTP error handler and the telemetry sink share one predicate, `isOperatorActionable`: the classifier that decides the status and the one that decides whether to report cannot disagree. At the HTTP boundary the status is not inferred, it is carried on the thrown value.

Like OBS-ERROR-009, the spec carries a positive control: after the malformed request it triggers a real `500` on the same server and requires **that** envelope, and only that one, to reach the collector.

#### A request the idle guard gives up on (OBS-ERROR-011)

The idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, 10 s by default) answers a request still running at its deadline with `503` and `Retry-After` (CLI-LOG-RUNTIME-008). That is a server-side failure the operator needs to see as a pattern, not only as a log line: a burst of them is the signature of an event loop held by one slow code step. So each cut is reported as one error event carrying the request's method and route, and a message saying the idle guard cut it, through the same reporter and the same dedup and rate guards as every other report. The handler that kept running is not the error and is not reported: the event is about the request that went unanswered.

The timeout and idle-guard criteria (OBS-ERROR-006/007/011) make a request slow by locking the PostgreSQL table it touches for a set time, from the spec's own session. A synchronous webhook cannot serve: it answers `202` with its run before either limit (DEC-1794).

### Implementation Notes

- **Minimal reporter, not the SDK** — a hand-rolled Sentry-envelope builder (~200 lines), not
  `@sentry/node`. Consistent with ADR-008's custom-Logger rationale (zero heavy deps,
  `bun build --compile`-safe).
- **Header allowlist, never denylist** — request headers are copied through an explicit allowlist so
  a newly-added sensitive header cannot leak by omission (standing rule S4).
- **Query values redacted unconditionally** — parameter NAMES survive, every VALUE becomes
  `[REDACTED]`. An allowlist is impossible over a config-driven query surface and a denylist of
  "sensitive" names would leak the first one nobody thought of (see § Secrets never reach the
  error store).
- **Double-report guard** — a `WeakMap<object, timestamp>` prevents the same error object being
  reported twice when it surfaces at multiple boundaries **within one failure**. It is TIME-scoped
  (`DEDUP_WINDOW_MS`), not permanent: a long-lived error object stays reportable on its next
  occurrence (OBS-ERROR-006).
- **Backpressure** — fingerprint dedup (60 s default, `SENTRY_DEDUP_WINDOW_MS`), a per-minute event
  cap, and HTTP 429 `Retry-After` muting keep a crash-looping app from flooding the backend. These
  are the guards that bound volume over time; object identity is not one of them.
- **Fresh error per failure** — middleware is configured to raise a NEW exception per occurrence
  rather than a re-thrown module-level singleton, so each report carries the stack of the request
  that actually failed (OBS-ERROR-007). The reporter serializes `err.stack` as-is; it cannot
  reconstruct a trace an error never had, so the invariant must hold at the raise site.

### Implementation References

- **Schema**: `src/domain/models/process-env/telemetry/sentry-dsn.ts` (`parseSentryDsn` — DSN grammar,
  public key + project id extraction; malformed → boot-aborting error)
- **Reporter**: `src/infrastructure/telemetry/sentry-envelope.ts` (`buildEventEnvelope`,
  `X-Sentry-Auth` header, V8 stack-frame parse) and `src/infrastructure/telemetry/error-reporter.ts`
  (allowlist scrub, time-scoped identity + fingerprint guards, rate cap, fire-and-forget POST)
- **Boot hook**: `activateTelemetry()` (DSN-gated) registering the `.onError` + process handlers
- **Fresh-error raise site**: `src/presentation/api/compose-api-routes.ts`
  (`applyRequestGuards` passes an exception FACTORY to `timeout()` so each `/api/*` timeout raises a
  new `HTTPException(504)` with a request-scoped stack)
- **E2E Spec**: `specs/cli/observability/error-reporting.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-LOG-EXPORT: Structured logs are exported over OTLP-HTTP when an endpoint is set

**As a** developer operating a deployed Sovrium app,
**I want to** have my server's structured log lines exported to my OTLP backend the moment
`OTEL_EXPORTER_OTLP_ENDPOINT` is set — carrying service identity and severity, with any auth headers I
configure — while stdout keeps its console format,
**so that** I can search and correlate production logs centrally without losing the local console
output my tooling and the CLI-server-logging contract already depend on.

### How It Works

With `OTEL_EXPORTER_OTLP_ENDPOINT` (or the full-URL `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`) set, the
engine stands up a dedicated `ManagedRuntime` hosting an OTLP-HTTP log exporter (the app-layer scope
finalizes right after boot, so the exporter cannot live in it). The `Logger` service gains a
**dual-write sink**: every line it already writes to the console is _also_ emitted as an OTLP log
record — inside the existing `LOG_LEVEL` gating, so stdout is byte-identical. Records are POSTed to
`<base>/v1/logs` (the spec-standard path is appended to the base endpoint; the `LOGS_ENDPOINT`
override is used verbatim) as OTLP-JSON: `resourceLogs → scopeLogs → logRecords`, each record
carrying `severityText`, the message in `body.stringValue`, and resource attributes identifying the
service. Any `OTEL_EXPORTER_OTLP_HEADERS` are attached to the request.

### Acceptance Criteria

| Spec ID            | Criterion                                                                                                                                                                                                                                                   | Status |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| OBS-LOG-001        | With `OTEL_EXPORTER_OTLP_ENDPOINT` set, an error-level Logger line is exported as an OTLP-HTTP log record POSTed to `<base>/v1/logs`, with `resourceLogs → scopeLogs → logRecords` containing `severityText: "ERROR"` and the message in `body.stringValue` | ✅     |
| OBS-LOG-002        | The exported OTLP resource carries `service.name` (from `OTEL_SERVICE_NAME`, else the app name, fallback `sovrium`), `service.version`, and `deployment.environment` attributes                                                                             | ✅     |
| OBS-LOG-003        | `OTEL_EXPORTER_OTLP_HEADERS` (`k=v,k2=v2`) values are passed through as HTTP headers on the `/v1/logs` request                                                                                                                                              | ✅     |
| OBS-LOG-004        | `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is honored verbatim as the full logs URL (no `/v1/logs` append), overriding the base endpoint                                                                                                                            | ✅     |
| OBS-LOG-005        | Log export is dual-write: the same log line still appears on stdout in the existing console format (telemetry does not replace or suppress console output)                                                                                                  | ✅     |
| OBS-LOG-006        | With `LOG_LEVEL=debug`, a debug-level Logger line is exported as an OTLP log record with `severityText: "DEBUG"`. The export runtime's minimum log level tracks `LOG_LEVEL`, so debug records reach the exporter                                            | ✅     |
| OBS-LOG-007        | The request correlation id is exported as a structured OTLP log-record attribute (`request.id`), not only as substring text in the message body                                                                                                             | ✅     |
| OBS-LOG-REGRESSION | Full log-export workflow: OTLP record delivery + severity/message, resource attributes, custom-header pass-through, verbatim `LOGS_ENDPOINT` override, and stdout dual-write                                                                                | ✅     |

### Implementation Notes

- **Dedicated `ManagedRuntime`** — the exporter runs in its own runtime, flushed on server shutdown
  (`shutdownTelemetry()` in `createStopEffect`), because the app-layer scope closes right after boot.
- **`@effect/opentelemetry` OTLP logger** — pure-Effect, fetch-based (no `@opentelemetry/*` runtime
  imports), so it survives `bun build --compile`. OTLP-JSON serialization (protobuf is a one-line
  fallback).
- **Byte-identical stdout** — the dual-write happens inside the existing `LOG_LEVEL` gate; `debug`
  lines export only when `LOG_LEVEL=debug`, exactly as they print only then. Static-build and
  `createAdmin` paths never activate the exporter.

### Implementation References

- **Schema**: `src/domain/models/process-env/telemetry/telemetry.ts` (`parseTelemetryConfig`,
  `isLogExportEnabled` — base vs `LOGS_ENDPOINT` resolution, header parsing, service-name fallback)
- **Sink / runtime**: `src/infrastructure/telemetry/telemetry-sink.ts` (dual-write into `Logger`) and
  `src/infrastructure/telemetry/observability-runtime.ts` (dedicated `ManagedRuntime` +
  `OtlpLogger.layer` + `FetchHttpClient.layer`)
- **E2E Spec**: `specs/cli/observability/log-export.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-PERFORMANCE: Sampled HTTP transactions feed performance monitoring when a trace sample rate is set

**As a** developer operating a deployed Sovrium app,
**I want to** have a configurable fraction of my HTTP requests emit performance transactions to my
Sentry-protocol backend when I set `SENTRY_TRACES_SAMPLE_RATE`, excluding static-asset noise,
**so that** I can see per-endpoint latency (p50/p95) in production while controlling telemetry volume,
and pay nothing when I leave sampling off.

### How It Works

When `SENTRY_DSN` is set **and** `SENTRY_TRACES_SAMPLE_RATE` is a float in `(0,1]`, a Hono timing
middleware times each request and, with probability equal to the sample rate, emits a Sentry
**transaction** envelope (item `type: "transaction"`). The transaction is named `METHOD <templated
route>` (`GET /`, `POST /api/forms/:name/submissions`) — the matched route _pattern_, never the
concrete URL — carries `start_timestamp` + `timestamp`, and a `contexts.trace` with
`op: "http.server"`. Static-asset paths (e.g. `/assets/*`) and the health route (`GET`/`HEAD /api/health`) are excluded to keep volume sane. Sampling
is per-request (`Math.random() < rate`), fire-and-forget, and defaults to **off** (rate `0`).

### The transaction name is the templated route (DEC-111)

The transaction name is a **grouping key**, not a label. A Sentry-compatible backend aggregates throughput and p50/p95
per distinct `transaction` value, so the name decides what an aggregate is _of_. A concrete path
(`POST /api/forms/contact/submissions`) would mint a transaction group per parameter value, and a
route carrying a record id one group per record: no group would be large enough to have a p95.

The `route` span attribute (OBS-TRACE-001) and the `route` metric label (OBS-METRIC-001/002) are
templated under the same _Cardinality Discipline_ rule of the METRICS story. All three signals group a
request the same way, which makes a transaction, its trace and its latency histogram readable side by
side.

The concrete URL is therefore not recoverable from the transaction _name_: high-cardinality identity
belongs on the per-request record, not on the aggregate key. The request-scoped log record
(`request.id`, OBS-LOG-007) is where an operator drilling from a slow endpoint into one slow request
looks.

OBS-PERF-010 is the guard: it is the only criterion here that can tell the two schemes apart, because
a single request produces a single name under either one.

### The health route is not sampled (OBS-PERF-011, DEC-858)

A load balancer, an uptime checker or a supervisor probes `/api/health` every few seconds. The route
runs no Effect and no query, so its latency says nothing about the app, and sampling it would spend
most of the trace quota on probes. The middleware emits nothing for `GET` and `HEAD /api/health`,
whatever the query string, the readiness probe `?probe=db` included. There is no variable to turn this
off and no list of routes to configure: it is the same rule as the static-asset exclusion. Error
reporting is separate: only performance sampling skips the route.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                        | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| OBS-PERF-001          | With `SENTRY_DSN` set and `SENTRY_TRACES_SAMPLE_RATE=1`, a sampled HTTP request POSTs a Sentry transaction envelope (item `type: "transaction"`) to the DSN envelope endpoint                                                                                    | ✅     |
| OBS-PERF-002          | The transaction event has `type: "transaction"`, a `transaction` name of the form `METHOD <templated route>` (e.g. `GET /`), a `start_timestamp` + `timestamp`, and a `contexts.trace` with `op: "http.server"`                                                  | ✅     |
| OBS-PERF-003          | With `SENTRY_TRACES_SAMPLE_RATE` unset (or `0`), a request emits no transaction envelope                                                                                                                                                                         | ✅     |
| OBS-PERF-004          | Static-asset requests (e.g. `/assets/*`) are excluded from performance sampling: no transaction envelope even at sample rate `1`                                                                                                                                 | ✅     |
| OBS-PERF-005          | With `SENTRY_TRACES_SAMPLE_RATE=1` and `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` **unset**, the transaction still carries the request span tree in a non-empty `spans[]`, including a `page.render` entry with a 16-hex `span_id` and `start_timestamp` < `timestamp` | ✅     |
| OBS-PERF-006          | With both pipelines armed, the transaction's `contexts.trace.trace_id` and `span_id` string-equal the OTLP root `http.server` span's `traceId` and `spanId` for the same request: one identity across both pipelines                                             | ✅     |
| OBS-PERF-007          | A request that 500s reports `contexts.trace.status: "internal_error"` and `tags["http.status_code"]: "500"`                                                                                                                                                      | ✅     |
| OBS-PERF-008          | The transaction reports the same DB-query count as the `X-Sovrium-Db-Queries` response header for that request, as `measurements["db.queries"].value` (asserted on a route whose count is > 0, named `POST /api/forms/:name/submissions`)                        | ✅     |
| OBS-PERF-009          | A request served entirely outside Effect (`GET /robots.txt`) still emits a complete transaction (real `start_timestamp`/`timestamp`, `status: "ok"`, `tags["http.status_code"]`) with an absent or empty `spans[]`                                               | ✅     |
| OBS-PERF-010          | Two requests to the same registered route with **different** path params (`/api/forms/contact/…`, `/api/forms/support/…`) produce ONE transaction name, `POST /api/forms/:name/submissions`, and no concrete param value appears in any transaction name         | ✅     |
| OBS-PERF-011          | No transaction is emitted for `GET` or `HEAD /api/health`, the readiness probe `?probe=db` included, at any sample rate, while the next request to another route still emits its own                                                                             | ✅     |
| OBS-PERF-REGRESSION   | Full performance workflow: transaction emitted at rate 1, correct transaction payload/trace context, no transaction when off, and static-asset exclusion                                                                                                         | ✅     |
| OBS-PERF-REGRESSION-2 | Full transaction-payload workflow: the span tree in `spans[]`, the shared trace identity, `internal_error` + status-code tag on a 500, the DB-query count matching the header, and the span-free Effect-less route                                               | [ ]    |
| OBS-PERF-REGRESSION-3 | Full templated-transaction-name workflow: two path params on one route collapse to a single transaction name (pinned until the templated name ships)                                                                                                             | [ ]    |

### Implementation Notes

- **Shares the envelope reporter** — transactions reuse `sentry-envelope.ts`
  (`buildTransactionEnvelope`), so performance requires `SENTRY_DSN` (same ingest path as errors).
- **Volume control** — static-asset exclusion + per-request sampling keep transaction volume
  proportional to the operator's chosen rate.
- **Templated name** — the middleware names the transaction from Hono's matched route pattern
  (`c.req.routePath`), not `c.req.path`. An unmatched request (a 404 with no registered route) has no
  pattern to report; the middleware falls back to a single constant rather than to the raw path,
  so an unknown address never adds a transaction group.

### Implementation References

- **Schema**: `src/domain/models/process-env/telemetry/telemetry.ts` (`isPerformanceEnabled` — requires DSN
  and a sample rate in `(0,1]`; out-of-range rate → boot-aborting error)
- **Middleware**: `src/infrastructure/telemetry/sentry-envelope.ts` (`buildTransactionEnvelope`) +
  the Hono timing middleware registered in server assembly (DSN + rate gated, static-path skip)
- **E2E Spec**: `specs/cli/observability/performance.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-BANNER: The startup banner reports active telemetry destinations with secrets masked

**As a** developer starting a Sovrium server,
**I want to** see at a glance which telemetry signals are active and where they send — with the DSN
key and OTLP header values never printed —
**so that** I can confirm my observability wiring on boot without a separate check, and be certain
that a shared terminal or a CI log never exposes my ingest secrets.

### How It Works

The startup banner collects a telemetry phase per active signal (via `collectTelemetryPhases()`),
each rendered as a `✓ Telemetry: <signal> → <host>` success line naming the destination **host only**
— parsed from the DSN / OTLP endpoint URL, with credentials stripped. Performance additionally shows
the sample percentage (`(10% sampled)`), and logs are tagged `(OTLP)`. A disabled signal contributes
**no line**. The DSN key and `OTEL_EXPORTER_OTLP_HEADERS` values are never rendered anywhere in
stdout.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                               | Status |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| OBS-BANNER-001        | With error reporting enabled, the startup banner prints `✓ Telemetry: errors → <host>` naming the destination host only; the DSN key never appears in stdout            | ✅     |
| OBS-BANNER-002        | With log export enabled, the banner prints `✓ Telemetry: logs → <host> (OTLP)`                                                                                          | ✅     |
| OBS-BANNER-003        | With performance enabled at `SENTRY_TRACES_SAMPLE_RATE=0.1`, the banner prints `✓ Telemetry: performance → <host> (10% sampled)`                                        | ✅     |
| OBS-BANNER-004        | `OTEL_EXPORTER_OTLP_HEADERS` secret values never appear in stdout: only the destination host is shown                                                                   | ✅     |
| OBS-BANNER-005        | With all three signals enabled together, the banner shows all three `✓ Telemetry:` lines in one boot and no secret (DSN key or header value) appears anywhere in stdout | ✅     |
| OBS-BANNER-REGRESSION | Full banner workflow: errors/logs/performance lines with host-only destinations, header-value masking, and the all-enabled composite with zero secret leakage           | ✅     |

### Implementation Notes

- **Host-only rendering** — the banner parses the destination host from the endpoint URL and drops
  userinfo/credentials before printing; the renderer is given the host, never the raw DSN/headers.
- **Silent when off** — a disabled signal contributes no phase, mirroring the silent-skip contract
  used by `collectPublicDirPhases` / `collectAiListenerPhases` (US-CLI-SERVER-LOGGING-STARTUP-OUTPUT).
- **Three of the five signals have a line** — `errors`, `logs` and `performance`; `traces` and
  `metrics` have none. An armed destination that refuses what it is sent is a WARN in the log
  (OBS-TRACE-005).

### Implementation References

- **Schema**: `src/domain/models/process-env/telemetry/telemetry.ts` (`parseTelemetryConfig` — the parsed,
  secret-free destination hosts the banner renders)
- **Banner**: `collectTelemetryPhases()` in `src/infrastructure/server/startup-degradation-phases.ts`
  (host-only phase lines; disabled = no line; never prints key/headers)
- **E2E Spec**: `specs/cli/observability/banner.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-DEFAULT-OFF: Telemetry is silent by default and fails loudly only when misconfigured

**As a** operator running a self-hosted Sovrium instance,
**I want to** be certain that setting no telemetry variables produces zero outbound telemetry and no
banner noise — while a _misconfigured_ value stops the boot with a clear message instead of failing
silently —
**so that** the self-hosted sovereignty default is preserved for anyone who wants no telemetry, and
anyone who does opt in learns about a typo immediately rather than debugging a silently-dead pipeline.

### How It Works

Telemetry configuration is validated during boot (`validateTelemetryConfiguration`, right after the
required-env-var check). When no gate variable is set, every signal resolves to off: no requests are
sent and the banner prints no `Telemetry` line. When a gate variable is **set but malformed** — a DSN
that does not parse, or a `SENTRY_TRACES_SAMPLE_RATE` outside `(0,1]` — the boot aborts with a
non-zero exit and an actionable message naming the offending variable. An **unset** variable is never
an error; only a set-but-invalid one is.

### Acceptance Criteria

| Spec ID            | Criterion                                                                                                                                                      | Status |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| OBS-OFF-001        | With no telemetry env vars set, triggering a server error produces zero outbound telemetry requests to the collector (all signals silent)                      | ✅     |
| OBS-OFF-002        | With no telemetry env vars set, the startup banner prints no `Telemetry` line at all (opt-in absence is silence, not a warning)                                | ✅     |
| OBS-OFF-003        | A set-but-malformed `SENTRY_DSN` aborts boot with a non-zero exit and an actionable error message naming `SENTRY_DSN`                                          | ✅     |
| OBS-OFF-004        | A `SENTRY_TRACES_SAMPLE_RATE` outside `(0,1]` (e.g. `2`) aborts boot with a non-zero exit and an actionable message naming the variable and its accepted range | ✅     |
| OBS-OFF-REGRESSION | Full default-off workflow: silent with no env (zero requests + no banner line), and fail-loud boot for a malformed DSN and an out-of-range sample rate         | ✅     |

### Implementation Notes

- **Unset ≠ malformed** — the validator only rejects _set-but-invalid_ values; an unset variable is
  silently off. This preserves the sovereignty default while catching operator typos on opt-in.
- **Empty string counts as off** — the env model treats an empty string as unset (off), so an env
  that exports `SENTRY_DSN=""` (or a test that passes it to defeat parent-env inheritance) resolves
  to off, not to a malformed-DSN boot failure.
- **Fail-loud placement** — `validateTelemetryConfiguration` runs early in `startServer` (right after
  `validateRequiredEnvVars`), before the port binds, so a misconfiguration never produces a
  half-started server.

### Implementation References

- **Schema**: `src/domain/models/process-env/telemetry/telemetry.ts` (`parseTelemetryConfig` — unset/empty →
  off; set-but-malformed → typed error) and `src/domain/models/process-env/telemetry/sentry-dsn.ts`
  (`parseSentryDsn`)
- **Boot validation**: `validateTelemetryConfiguration` yielded in `startServer` right after
  `validateRequiredEnvVars`
- **E2E Spec**: `specs/cli/observability/default-off.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-METRICS: Runtime metrics are pushed over OTLP-HTTP when an endpoint is set

> **Status**: Complete.

**As a** developer operating a deployed Sovrium app,
**I want to** have my server's runtime metrics — HTTP-request rate and latency, database query
latency, automation-run outcomes, AI usage, and the free Effect fiber/runtime metrics — pushed to my
OTLP backend the moment I set `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`, on the shared observability
runtime but behind **its own** gate, so I can turn metrics on or off without touching log export,
**so that** I get per-endpoint throughput and p50/p95 latency, database and automation health, and AI
cost visibility in one dashboard — without opening a scrape port, or paying anything when I leave the
endpoint unset.

> **Push is not the only way out (DEC-1561).** An operator who runs Prometheus rather than an OTLP
> receiver has an opt-in scrape endpoint with the same two properties, nothing paid when unset and no
> extra port: it is off unless `SOVRIUM_METRICS_TOKEN` is set, it is `GET /api/metrics` on the app's
> own port, and it answers 404 to anyone without the token. See
> `US-INFRASTRUCTURE-OBSERVABILITY-METRICS-SCRAPE` below.

### How It Works

When `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` is set — **and only then**; the base
`OTEL_EXPORTER_OTLP_ENDPOINT` alone does not arm metrics, see _The Metrics Gate_ below — the
unified observability `ManagedRuntime` gains an `OtlpMetrics.layer` tee alongside the existing
`OtlpLogger.layer` — the same runtime, the same `FetchHttpClient`, the same
`Layer.provide(OtlpSerialization.layerJson)`. `OtlpMetrics` uses a **polling reader**: every
`exportInterval` (env `OTEL_METRIC_EXPORT_INTERVAL`, default 10 s) it snapshots the global Effect
`Metric` registry, serializes it as OTLP-JSON (`resourceMetrics → scopeMetrics → metrics`, each metric
carrying `sum` / `gauge` / `histogram` datapoints with label attributes), and **PUSHES** it to the
configured endpoint, which is used **verbatim** — the OTel convention for a per-signal endpoint
variable, and the behaviour `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` already has (OBS-LOG-004). Include the
`/v1/metrics` path yourself; nothing is appended for you. This is an OTLP push over `FetchHttpClient`
and opens no new listening port. The opt-in scrape endpoint of the METRICS-SCRAPE story reads the same
registry and is gated by its own variable; neither depends on the other.

Instrumentation records into the `Metric` registry at the seams that already exist: a Hono middleware
increments the HTTP-server request counter and observes the request-duration histogram (labeled by
method, **templated** route, and status); the database access layer observes query duration; the
automation runner counts runs and observes run duration; and the AI service counts calls and tokens
and observes latency. Because the reader snapshots the whole registry, the Effect runtime's own
fiber/runtime metrics ride along for free.

Binary-safety is preserved: `OtlpMetrics` and `OtlpSerialization` are imported by **subpath**
(`@effect/opentelemetry/OtlpMetrics`, `@effect/opentelemetry/OtlpSerialization`), never the
`@effect/opentelemetry` barrel (which pulls `@opentelemetry/*` and breaks `bun build --compile`).

### The Metric Set

OTel-semantic-convention-aligned instruments. Duration histograms are recorded in **seconds** (`s`),
matching the OTel `*.duration` convention; counters use UCUM annotation units. Every label set is
bounded (see _Cardinality Discipline_).

| Instrument                         | Type                | Unit            | Labels                           | Notes                                                                                  |
| ---------------------------------- | ------------------- | --------------- | -------------------------------- | -------------------------------------------------------------------------------------- |
| `http.server.request.count`        | Counter (monotonic) | `{request}`     | `method`, `route`, `status`      | `route` is the **templated** path (`/api/tables/:slug`); `status` is the numeric code. |
| `http.server.request.duration`     | Histogram           | `s`             | `method`, `route`, `status`      | Server-side handling latency per request.                                              |
| `db.query.duration`                | Histogram           | `s`             | `operation`, `table`             | `operation` = SQL verb (`select`/`insert`/`update`/`delete`); `table` = logical table. |
| `automation.run.count`             | Counter (monotonic) | `{run}`         | `automation`, `status`           | `status` = `success` \| `error`; `automation` = definition name (bounded by config).   |
| `automation.run.duration`          | Histogram           | `s`             | `automation`                     | Wall-clock duration of one automation run.                                             |
| `automation.run.db.statements`     | Histogram           | `{statement}`   | `automation`                     | SQL statements one automation run issued (OBS-TRACE-AUTO-003).                         |
| `automation.run.db.transactions`   | Histogram           | `{transaction}` | `automation`                     | Transactions one automation run opened.                                                |
| `automation.run.db.catalog_probes` | Histogram           | `{statement}`   | `automation`                     | Schema-catalog lookups one automation run issued.                                      |
| `ai.request.count`                 | Counter (monotonic) | `{request}`     | `provider`, `model`, `operation` | `operation` = e.g. `chat` \| `embedding` \| `field`.                                   |
| `ai.tokens.total`                  | Counter (monotonic) | `{token}`       | `provider`, `model`, `type`      | `type` = `input` \| `output`; feeds AI cost dashboards.                                |
| `ai.request.duration`              | Histogram           | `s`             | `provider`, `model`, `operation` | End-to-end AI call latency.                                                            |

**Free runtime metrics.** The polling reader snapshots the _entire_ `Metric` registry, so the Effect
runtime's built-in fiber/runtime metrics (active/started fibers, fiber lifetimes, etc.) are exported
automatically alongside the instruments above — no extra wiring, no extra labels to manage.

### The Metrics Gate — its own explicit endpoint (DEC-111)

Metrics are armed by `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` **alone**. The base
`OTEL_EXPORTER_OTLP_ENDPOINT` arms **log export only**.

Each signal has exactly one gate, which is the honest reading of the ecoconception rule **"emit
nothing you didn't ask for"** ([ADR-013](../../../architecture/decisions/013-ecoconception-as-platform-property.md)):
a variable that arms two exporters cannot express "I want one of them", and a backend that accepts
logs may mount no metrics route.

```bash
# logs derive from the base; metrics need their own endpoint, path included
OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp.example.com
OTEL_EXPORTER_OTLP_METRICS_ENDPOINT=https://otlp.example.com/v1/metrics
```

### Cardinality Discipline

The single most important constraint for a metrics pipeline: **labels must have bounded cardinality**,
or the backend's time-series count explodes and the cost/query performance collapses.

- **Routes are templated, never raw.** The `route` label is the matched route _pattern_
  (`/api/tables/:slug`, `/api/tables/:slug/records/:id`), never the concrete URL. A raw URL carrying
  record ids or query strings would mint an unbounded series per request — forbidden.
- **Status is the numeric response code.** `status` is the HTTP status _code_ (`"200"`, `"404"`), not
  the raw URL and not a free-form message. Codes are chosen over a `2xx`/`4xx` _class_ because the set
  is already small and bounded (~60 values) and code-level granularity lets operators distinguish
  `401` vs `403` vs `404` — security-relevant given the 404-anti-enumeration rule (standing rule S1) —
  while matching the OTel `http.response.status_code` convention.
- **No high-cardinality identifiers as labels — ever.** User ids, record ids, session ids, request
  correlation ids, full URLs, and raw SQL text are **never** labels. (Request correlation id already
  travels on the exported _log_ record as the `request.id` attribute — see OBS-LOG-007 — which is the
  correct home for high-cardinality correlation.)
- **Config-bounded labels are safe.** `table`, `automation`, `provider`, and `model` are bounded by
  the app configuration (a finite set of tables/automations/providers), so they are safe as labels.
  `model` is bounded by rule rather than by the config, since a step's model may be filled in from
  a request: it is the instance's configured model when the call uses it, and `_OTHER` for any other
  model, on the metrics and on the `ai.request` span alike (DEC-1561 Amendment A2).

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                                    | Status |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| OBS-METRIC-001          | With `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` set, serving an HTTP request increments `http.server.request.count`, exported as an OTLP-JSON sum datapoint PUSHed to that endpoint with `method`, templated `route`, and numeric `status` labels | ✅     |
| OBS-METRIC-002          | The `http.server.request.duration` histogram is exported to `/v1/metrics` with a datapoint on the templated `route` label and an observation `count` reflecting the served request(s)                                                        | ✅     |
| OBS-METRIC-003          | With only the base `OTEL_EXPORTER_OTLP_ENDPOINT` set, a served request POSTs **no** `/v1/metrics` request across several poll intervals, while `/v1/logs` records keep flowing from the same boot: the two signals are independently gated   | ✅     |
| OBS-METRIC-REGRESSION   | Full HTTP-server metrics-export workflow: a single boot + poll snapshot carries both the request counter (with `{method, route, status}`) and the request-duration histogram (templated `route` + count)                                     | ✅     |
| OBS-METRIC-REGRESSION-2 | Full metrics-gate workflow: the base endpoint alone arms log export and pushes no metrics (pinned until the metrics gate moves off the base variable)                                                                                        | [ ]    |

> **Scope of this contract.** The E2E spec proves _datapoint delivery + labeling + cardinality
> discipline_ for the HTTP-server family (the instruments a single HTTP request exercises). The
> DB / automation / AI instruments in _The Metric Set_ are the same delivery mechanism with different
> registry keys; the seam criteria of the TRACING story cover them.

### Implementation Notes

- **Same runtime, separate gate** — `OtlpMetrics.layer({ url, headers, resource, exportInterval })` is
  merged onto the existing `buildLayer(withOtlp)` in `observability-runtime.ts` next to
  `OtlpLogger.layer`. Metrics do not get their own runtime, but they do get their own gate: the tee is
  added only when `resolveMetricsExport` returns a config, and that resolver reads
  `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` **only** (DEC-111).
- **Polling reader for the push** — the reader snapshots `Metric` on `exportInterval` and pushes. A
  spec must await at least one poll cycle (hence the short `OTEL_METRIC_EXPORT_INTERVAL` in the E2E
  spec). The scrape endpoint (`GET /api/metrics`, METRICS-SCRAPE story, DEC-1561) is separate and
  opt-in; this story's push does not need it and does not arm it.
- **Default-off, sovereignty-preserving** — no gate variable ⇒ no reader, no outbound metrics. There
  is no `app.metrics.*` schema field; metrics are operator infrastructure (env only), per
  [ADR-013](../../../architecture/decisions/013-ecoconception-as-platform-property.md), DEC-066 and
  DEC-111.
- **Binary-safe subpath imports** — `@effect/opentelemetry/OtlpMetrics` +
  `@effect/opentelemetry/OtlpSerialization` only; never the barrel.
- **Flush on shutdown** — the reader is disposed with the runtime in `disposeObsRuntime`
  (`shutdownTelemetry`), flushing a final snapshot with a short timeout.

### Implementation References

- **Schema**: `src/domain/models/process-env/telemetry/telemetry.ts` — `resolveMetricsExport` reads
  `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` and nothing else (used verbatim); `exportInterval` is parsed
  from `OTEL_METRIC_EXPORT_INTERVAL` (default 10 000 ms). `resolveTraces` has the same shape;
  `resolveLogExport` alone falls back to the base endpoint
- **Runtime**: `src/infrastructure/telemetry/observability-runtime.ts` — the `OtlpMetrics.layer` tee in
  `buildLayer`, next to `OtlpLogger.layer`
- **Instrumentation**: a Hono metrics middleware (HTTP counter + duration histogram, templated route +
  numeric status), plus `Metric` observations at the DB access, automation-runner, and AI-service
  seams
- **Env knob**: `OTEL_METRIC_EXPORT_INTERVAL` (ms) → `OtlpMetrics.layer({ exportInterval })` — the poll
  interval; a short value lets the E2E spec observe an export within its wait window
- **Test fixture**: `specs/fixtures/telemetry.ts` — `TelemetryCollector.parseOtlpMetrics(body)` returns
  `{ resourceAttributes, metrics }`, each metric exposing label-collapsed `dataPoints` (the accessor
  for received metric datapoints); the collector captures `/v1/metrics` POSTs via the same generic
  request recorder as `/v1/logs`
- **E2E Spec**: `specs/cli/observability/metrics-export.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-TRACING: HTTP requests become root spans with correlated child spans and logs when a traces endpoint is set

> **Status**: Complete. The criteria are about the **emitter**: a backend that mounts no `/v1/traces` route answers 404 and receives nothing, which the server reports as a WARN (OBS-TRACE-005).

**As a** developer operating a deployed Sovrium app,
**I want to** have each HTTP request captured as a distributed **trace** — a root `http.server` span
carrying the request's method, templated route, and correlation id, with child spans on the seams it
touches (page/SSR render, DB query, automation run, AI call) — exported to my OTLP backend the moment
I set `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, and with the logs emitted during that request
automatically carrying the same `traceId`,
**so that** I can see a request's full latency waterfall and jump from any log line straight to the
trace it belongs to, while paying nothing
(and adding no cardinality) when I leave tracing off.

### How It Works

When `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` is set, the unified observability `ManagedRuntime` gains an
`OtlpTracer.layer` tee alongside the existing `OtlpLogger.layer` (and the `OtlpMetrics.layer`)
— the same runtime, the same `FetchHttpClient`, the same `Layer.provide(OtlpSerialization.layerJson)`,
the same `otlpResource()` identity. Because a span's exporter fiber must live in the **pre-built**
runtime (its scope is acquired at boot in `initObsRuntime` and released in `disposeObsRuntime`), the
tracer lives on the observability runtime, not in the app layer, whose scope closes right after boot.

Each HTTP request is turned into a **root span**: the Hono handler `Effect` is run through the
observability runtime wrapped in `Effect.withSpan('http.server …', { attributes: { method, route,
'request.id' } })`. The
`route` attribute is the **templated** route pattern (`/api/tables/:slug`), never the concrete URL —
the same cardinality discipline the metrics story applies to its `route` label. Inside that request
span, the use-case seams open **descendant spans** (`Effect.withSpan` on the page/SSR renderer, the
DB access layer, the automation runner, the AI service), so each one's `parentSpanId` chain reaches
the request root and the backend reconstructs the latency waterfall. That chain is not one hop —
see _Trace Shape: Three Levels, Not Two_ below for the layer the use-case itself contributes.

**Auto log↔trace correlation.** `OtlpLogger` reads the emitting fiber's current span
(`Tracer.ParentSpan`) and, when present, stamps the record's `traceId`/`spanId` from it. Because the
request's logs are emitted **inside** the request span, every exported log record for that request
carries the root span's `traceId` — with zero extra wiring. A log emitted **outside** any span (boot
lines before/without a request) carries no `traceId`, so the correlation is exact.

Sampling is the operator's **ecoconception volume lever**: `OTEL_TRACES_SAMPLER` /
`OTEL_TRACES_SAMPLER_ARG` (OTel-standard names) control the sampled fraction, defaulting to a **low**
ratio once armed (traces themselves stay **default-off** until the endpoint is set). It lives in env,
never in the app schema (there is no `app.traces.*` field), per
[ADR-013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) and DEC-066.

Binary-safety is preserved: `OtlpTracer` and `OtlpSerialization` are imported by **subpath**
(`@effect/opentelemetry/OtlpTracer`, `@effect/opentelemetry/OtlpSerialization`), never
the `@effect/opentelemetry` barrel (which pulls
`@opentelemetry/*` and breaks `bun build --compile`).

### The Export Gate — explicit endpoint

**Logs** derive from the base `OTEL_EXPORTER_OTLP_ENDPOINT` (appending `/v1/logs`); **traces and
metrics do not**. Arming traces requires an **explicit** `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` — the
base endpoint alone leaves traces off, for two reasons:

1. **Don't flood a backend that isn't ingesting spans.** A backend that accepts logs may mount no
   traces route. Deriving traces from the base endpoint would arm span export the instant an operator
   turns on logs, wasting egress. An explicit endpoint makes arming traces a deliberate act.
2. **Span volume is categorically heavier than logs/metrics.** A per-request trace with child spans is
   the highest-volume signal; gating it behind its own endpoint (plus the sampling lever) keeps the
   sovereignty/ecoconception default of "emit nothing you didn't ask for" honest.

Reason 1 applies to metrics too, which have their own gate (DEC-111). Log export is the only signal that
derives from the base, because it is the one every OTLP backend accepts. `resolveTraces` implements the
gate (it reads only `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`) and the sampler knobs.

### Trace Shape: Three Levels, Not Two

One request is one trace, and that trace is **at least three levels deep**, because every
application use-case opens its own span:

```text
http.server <METHOD> <templated route>              ← the request root (empty parentSpanId)
  └── <domain>.<use-case>                            ← the use-case's own span
        └── db.query | automation.run | ai.request   ← the shared seam
```

Concretely:

| Route                                 | Use-case span                        | Seam span        |
| ------------------------------------- | ------------------------------------ | ---------------- |
| `GET /api/tables/:tableId/records`    | `tables.create-list-records-program` | `db.query`       |
| `POST /api/automations/:name/trigger` | `automations.run-manual-automation`  | `automation.run` |

A seam span is therefore a **descendant** of the request root, not its child — and the depth between
them is not fixed. The automation trigger carries a further shared step
(`automations.execute-automation-run`) between the use-case and the seam, and a use-case that grows
a sub-program grows another level with it.

**What the seam criteria promise is ANCESTRY, not depth.** The seam chains **up to** the request root,
so one trace answers "what did this request do". The layer count belongs to the use-case: pinning it
would make a legitimate new layer look like a broken trace.

The use-case span is asserted separately and directly — it IS an immediate child of the root — so
the middle level is a contract in its own right rather than something the ancestry walk merely
tolerates.

> **`ai.request` is the exception.** `POST /api/ai/chat` opens no use-case span, so `ai.request` is an
> immediate child of the request root, and OBS-TRACE-AI-001 asserts exactly that.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Status |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| OBS-TRACE-001             | With `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` set and full sampling, serving an HTTP request POSTs a span batch to `<endpoint>/v1/traces` containing a **root** `http.server …` span (empty `parentSpanId`) carrying `method`, templated `route`, and `request.id` attributes                                                                                                                                                                                                                                                        | ✅     |
| OBS-TRACE-002             | The same trace batch contains at least one **child** span whose `parentSpanId` equals the root span's `spanId` (a use-case seam, such as page/SSR render, chains under the request root)                                                                                                                                                                                                                                                                                                                                         | ✅     |
| OBS-TRACE-003             | A `/v1/logs` record emitted **during** the traced request carries the **same** `traceId` as the root span. This is the auto log↔trace correlation (a log outside any span carries no `traceId`, so the match is exact)                                                                                                                                                                                                                                                                                                           | ✅     |
| OBS-TRACE-004             | A route whose handler runs several Effect programs (`POST /api/forms/:name/submissions` runs three) still produces exactly **one** root span (empty `parentSpanId`) for one request, and every captured span shares that root's `traceId`: one request is one trace                                                                                                                                                                                                                                                              | ✅     |
| OBS-TRACE-005             | When the traces endpoint refuses the batch (a collector that mounts no traces route answers **404** on `/v1/traces`), `server.output()` carries a WARN line naming `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, so the drop is never silent                                                                                                                                                                                                                                                                                             | ✅     |
| OBS-TRACE-REGRESSION      | Full tracing workflow in one boot: the root `http.server` span with its attributes, a child span chaining to the root, and a log record correlated to the root's `traceId`                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| OBS-TRACE-REGRESSION-2    | One request is one trace on a multi-Effect route, and a refused span batch is reported as a WARN naming the endpoint variable                                                                                                                                                                                                                                                                                                                                                                                                    | [ ]    |
| OBS-TRACE-DB-001          | With traces armed + full sampling, an authenticated `GET /api/tables/:tableId/records` POSTs a span batch to `/v1/traces` containing a **`db.query`** span that chains up to the root `http.server` span (of templated `route` `/api/tables/:tableId/records`) through the `tables.create-list-records-program` use-case span, itself an immediate child of the root, and carrying `operation: "select"` + `table` (the logical table name) attributes                                                                           | ✅     |
| OBS-TRACE-DB-002          | The same request pushes a **`db.query.duration`** histogram datapoint to `/v1/metrics` labeled `operation: "select"` and `table` (the logical table name), with an observation `count` ≥ 1. This makes the DB-query-latency instrument from the METRICS story's _Metric Set_ testable                                                                                                                                                                                                                                            | ✅     |
| OBS-TRACE-DB-REGRESSION   | Full DB-seam workflow in one boot: one authenticated records read yields both the `db.query` span chaining under the request root through its use-case span (with `{operation, table}` attributes) and the correlated `db.query.duration` metric datapoint (`{operation, table}` labels)                                                                                                                                                                                                                                         | ✅     |
| OBS-TRACE-AI-001          | With traces armed + full sampling, an authenticated `POST /api/ai/chat` POSTs a span batch to `/v1/traces` containing an **`ai.request`** child span whose `parentSpanId` equals the root `http.server` span (of templated `route` `/api/ai/chat`) and carrying `provider`, `model`, and `operation: "chat"` attributes                                                                                                                                                                                                          | ✅     |
| OBS-TRACE-AI-002          | The same request pushes **`ai.request.duration`** (histogram) and **`ai.request.count`** (sum) datapoints to `/v1/metrics`, each labeled `provider`, `model`, and `operation: "chat"`, with an observation `count` / value ≥ 1. This makes the AI-request instruments from the METRICS story's _Metric Set_ testable                                                                                                                                                                                                             | ✅     |
| OBS-TRACE-AI-003          | With traces armed + full sampling, so every AI request runs inside a sampled span whose context an HTTP client would forward, an authenticated chat turn and an automation's AI `generate` step each reach the provider with no trace header: none of `traceparent`, `tracestate`, `baggage`, `b3`, `x-b3-*` or another vendor's trace header. The trace ids are the instance's own correlation data and an AI provider is an outside party; the instance's own spans are unchanged                                              | ✅     |
| OBS-TRACE-AI-REGRESSION   | Full AI-seam workflow in one boot: one authenticated chat turn yields both the `ai.request` child span chaining under the request root (with `{provider, model, operation}` attributes) and the correlated `ai.request.duration` + `ai.request.count` datapoints (`{provider, model, operation}` labels)                                                                                                                                                                                                                         | ✅     |
| OBS-TRACE-AUTO-001        | With traces armed + full sampling, an authenticated `POST /api/automations/:name/trigger` (manual trigger) POSTs a span batch to `/v1/traces` containing an **`automation.run`** span that chains up to the root `http.server` span (of templated `route` `/api/automations/:name/trigger`) through the `automations.run-manual-automation` use-case span, itself an immediate child of the root, and carrying `automation` (the definition name) + `status: "success"` attributes                                               | ✅     |
| OBS-TRACE-AUTO-002        | The same run pushes **`automation.run.duration`** (histogram, labeled `automation`) and **`automation.run.count`** (sum, labeled `automation` + `status: "success"`) datapoints to `/v1/metrics`, with an observation `count` / value ≥ 1. This makes the automation-run instruments from the METRICS story's _Metric Set_ testable                                                                                                                                                                                              | ✅     |
| OBS-TRACE-AUTO-REGRESSION | Full automation-seam workflow in one boot: one authenticated manual trigger yields both the `automation.run` span chaining under the request root through its use-case span (with `{automation, status}` attributes) and the correlated `automation.run.duration` + `automation.run.count` datapoints                                                                                                                                                                                                                            | ✅     |
| OBS-TRACE-AUTO-003        | With metrics armed, an automation on a 6-field cron trigger (`* * * * * *`) whose one action reads one record pushes, after at least one scheduled run, the three per-run database-cost histograms **`automation.run.db.statements`**, **`automation.run.db.transactions`** and **`automation.run.db.catalog_probes`** to `/v1/metrics`, each a histogram with a datapoint labeled `automation` (the definition name) and an observation `count` of at least 1. A scheduled run off any request is measured like a triggered one | ✅     |
| OBS-TRACE-AUTO-004        | For that same scheduled one-record read, the per-run averages (`sum / count`) stay within the stated budget: at least 2 and at most 25 statements (the run's own bookkeeping plus the read), at most 4 transactions and at most 3 catalog lookups per run. A run that suddenly re-reads its definition or the table's columns many times breaks the budget                                                                                                                                                                       | ✅     |
| OBS-TRACE-AUTO-005        | With traces armed + full sampling, a manual trigger whose one action reads one record exports an `automation.run` span carrying the run's own database cost as integer attributes `db.query.count` (between 2 and 25), `db.transaction.count` and `db.catalog_probe.count` (each between 0 and its ceiling above). It is the cost of the run alone: its `db.query.count` is strictly lower than the one the request's root span reports for the whole request                                                                    | ✅     |

> **Scope of this contract.** The first criteria prove the tracing _mechanism_ on what a single HTTP
> request guarantees: the request-edge **root span** (attributes + templating discipline), **one child
> span** chaining under it (the page/SSR-render seam a `GET /` reliably fires), and **auto log↔trace
> correlation**. The DB, AI and automation seams have their own criteria, described below.

### Seam Tracing — the DB access layer emits both a child span and a duration metric

The seam is the **shared query executor** every table read/write funnels through (`listRecords` /
`getRecord` / the CRUD writers, over `executeRawTypedOn`). Instrumenting it **once**
covers every route that touches the database. Serving one authenticated
`GET /api/tables/:tableId/records` (a `SELECT`) emits **both** signals from that
single seam:

- a **`db.query` span** whose `parentSpanId` chain reaches the request's root
  `http.server GET /api/tables/:tableId/records` span — through the
  `tables.create-list-records-program` use-case span, per _Trace Shape: Three Levels, Not Two_ —
  carrying `operation` (the SQL verb) and `table` (the logical table) as **span attributes**; and
- a **`db.query.duration`** histogram datapoint (the DB-query-latency instrument already named in the
  METRICS story's _The Metric Set_) labeled `{ operation, table }` — this criterion makes that
  instrument's delivery and labeling testable.

**Chosen names / labels (stable contract).** The child span is named **`db.query`** — parallel to the
root `http.server` span and to the `db.query.*` metric family. Its attributes and the metric's labels
are the **same bounded set**: `operation` ∈ {`select`, `insert`, `update`, `delete`} and `table` = the
logical table name (config-bounded). No raw SQL, record ids, session ids, or user ids ever appear as a
span attribute or a metric label (Cardinality Discipline — the request correlation id already rides the
exported _log_ record as `request.id`, per OBS-LOG-007).

> **Scope.** These criteria live on the **TRACING** story because one spec proves the seam emits
> **both** signals (span + metric). `db.query.duration` is _defined_ in the METRICS story's _The Metric
> Set_. The `insert`/`update`/`delete` verbs are the same mechanism on the same executor. The spec is
> `specs/cli/observability/tracing-db-seam.spec.ts`.

### Per-run database cost (OBS-TRACE-AUTO-003..005)

An automation fired every second can cost far more database work than its one visible step suggests:
the run re-reads its definition, introspects the table it reads, and books its own run and step rows. A
cron fire runs outside every request, so the request-scoped counter (`X-Sovrium-Db-Queries`, the root
span's `db.query.count`) does not see it. These criteria make that cost observable for every run,
whatever started it.

Three counters are kept per run and reported twice — as `automation.run` span attributes, and as
histograms labeled `{ automation }` only (the same bounded label the duration histogram carries):

| Counter         | Span attribute           | Histogram                          | What one unit is                                                                                                                                                         |
| --------------- | ------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| statements      | `db.query.count`         | `automation.run.db.statements`     | one SQL statement the run issued, counted where the request counter counts                                                                                               |
| transactions    | `db.transaction.count`   | `automation.run.db.transactions`   | one transaction the run opened                                                                                                                                           |
| catalog lookups | `db.catalog_probe.count` | `automation.run.db.catalog_probes` | one statement against the schema catalog: `information_schema`, `pg_catalog`, `sqlite_master`/`sqlite_schema`, or the `pragma_table_info`/`pragma_table_xinfo` functions |

- **The span attributes reuse the request's key**, `db.query.count`, plus two siblings in the same
  shape. A dashboard that already reads statements per request reads statements per run with the same
  key, scoped by span name.
- **A run's numbers are its own.** A run started inside a request (a manual trigger, a webhook) is
  measured as the difference between the counters before and after the run, so the request's sign-in
  and routing statements are not charged to the automation, and the request total still includes them.
- **The budget in OBS-TRACE-AUTO-004 is a guard, not a target.** The ceilings leave room for both
  engines and for ordinary change, and catch a run that multiplies its work.
- **No new configuration and no new environment variable.** The histograms ride the metrics gate
  (`OTEL_EXPORTER_OTLP_METRICS_ENDPOINT`), the attributes ride the traces gate; with neither set the
  counters cost a few integer increments per statement and export nothing.

### Seam Tracing — the AI service layer emits both a child span and duration/count metrics

The seam is the **shared provider port** every AI request funnels through (`AiService.chat` in `AiLive` —
the generic chat route, the agent action handler, and AI-compute field refinement all reach the provider
through it). Instrumenting it **once** covers every AI surface. Serving one authenticated
`POST /api/ai/chat` (a `chat` request) emits **both** signals from that single seam:

- an **`ai.request` child span** whose `parentSpanId` chains to the request's root
  `http.server POST /api/ai/chat` span, carrying `provider`, `model`, and `operation` (`chat`) as **span
  attributes**; and
- **`ai.request.duration`** (histogram) + **`ai.request.count`** (sum) datapoints (the AI-request
  instruments named in the METRICS story's _The Metric Set_) labeled `{ provider, model, operation }`
  — these criteria make their delivery and labeling testable.

**Chosen names / labels (stable contract).** The child span is named **`ai.request`** — parallel to the
root `http.server` span, the `db.query` seam span, and the `ai.request.*` metric family. Its attributes
and the metrics' labels are the **same bounded set**: `provider` and `model` (config-bounded by the
resolved AI provider/model — e.g. `openai` / `mock-model`) and `operation` ∈ {`chat`, `embedding`,
`field`}. No prompt text, message content, user ids, or API keys ever appear as a span attribute or a
metric label (Cardinality Discipline — the request correlation id already rides the exported _log_ record
as `request.id`, per OBS-LOG-007).

> **Scope.** These criteria live on the **TRACING** story because one spec proves the seam emits
> **both** signals (span + metrics). `ai.request.duration` / `ai.request.count` are _defined_ in the
> METRICS story's _The Metric Set_. The `embedding` / `field` operations and `ai.tokens.total` are the
> same mechanism on the same port. The spec is `specs/cli/observability/tracing-ai-seam.spec.ts`.

### Seam Tracing — the automation runner emits both a child span and duration/count metrics

The seam is the **shared run-loop orchestrator** every trigger funnels through (`executeAutomationRun` —
manual, webhook, cron, record-event, and form triggers all resolve to it). Instrumenting it **once** covers
every trigger type. Serving one authenticated `POST /api/automations/:name/trigger` (a **manual** trigger,
chosen because `handleManualTrigger` awaits the run and returns its terminal status in the same request — no
async fire-and-forget window to race) emits **both** signals from that single seam:

- an **`automation.run` span** whose `parentSpanId` chain reaches the request's root
  `http.server POST /api/automations/:name/trigger` span — through the
  `automations.run-manual-automation` use-case span and the shared
  `automations.execute-automation-run` step, per _Trace Shape: Three Levels, Not Two_ — carrying
  `automation` (the definition name) and `status` (`success` | `error`) as **span attributes**; and
- **`automation.run.duration`** (histogram, labeled `{ automation }`) + **`automation.run.count`** (sum,
  labeled `{ automation, status }`) datapoints (the automation-run instruments named in the METRICS
  story's _The Metric Set_) — these criteria make their delivery and labeling
  testable.

**Chosen names / labels (stable contract).** The child span is named **`automation.run`** — parallel to the
`db.query` seam span and the `automation.run.*` metric family. Its span attributes are `automation` (the
config-bounded definition name) + `status` (the engine-level terminal status: `success` | `error`); the
metrics carry `{ automation }` (duration) and `{ automation, status }` (count) — the same bounded set. No
trigger payload, run ids, user ids, or step output ever appears as a span attribute or a metric label
(Cardinality Discipline — the request correlation id already rides the exported _log_ record as `request.id`,
per OBS-LOG-007).

> **Scope.** These criteria live on the **TRACING** story because one spec proves the seam emits
> **both** signals (span + metrics). `automation.run.duration` / `automation.run.count` are _defined_ in
> the METRICS story's _The Metric Set_. The webhook / cron / record-event / form trigger types are the
> same mechanism on the same orchestrator. The spec is
> `specs/cli/observability/tracing-automation-seam.spec.ts`.

### Implementation Notes

- **Same runtime, additive tee** — `OtlpTracer.layer({ url, headers, resource, exportInterval })` is
  merged onto the existing `buildLayer(withOtlp)` in `observability-runtime.ts` next to
  `OtlpLogger.layer` / `OtlpMetrics.layer`, gated on `getTelemetryConfig().traces`.
- **Request edge → root span** — the server assembly runs each Hono handler `Effect` through the
  observability runtime under `Effect.withSpan('http.server …', { attributes: { method, route,
'request.id' } })`, so every request is a root span. `route` is the **templated** pattern (bounded
  cardinality — never the raw URL); `request.id` reuses the existing correlation id (the same id
  OBS-LOG-007 exports as a log attribute).
- **Descendant spans on seams** — `Effect.withSpan` at the page/SSR renderer, the DB access layer,
  the automation runner, and the AI service, so each one chains UP TO the request root. Not
  necessarily in one hop: the use-case between contributes its own span (_Trace Shape: Three Levels,
  Not Two_).
- **Auto-correlation is free** — no code stamps `traceId` onto logs; `OtlpLogger` already reads the
  fiber's `Tracer.ParentSpan`. Making request logs land inside the request span is the whole
  requirement; boot logs (no span) correctly carry no `traceId`.
- **Sampling = ecoconception lever** — `OTEL_TRACES_SAMPLER` / `OTEL_TRACES_SAMPLER_ARG` control
  volume, default-low once armed; traces stay default-off until the endpoint is set. Env only, never
  schema (ADR-013 / DEC-066).
- **Binary-safe subpath imports** — `@effect/opentelemetry/OtlpTracer` + `.../OtlpSerialization`
  only; never the barrel.
- **Flush on shutdown** — the tracer is disposed with the runtime in `disposeObsRuntime`
  (`shutdownTelemetry`), flushing a final span batch with a short timeout.

### Implementation References

- **Schema**: `src/domain/models/process-env/telemetry/telemetry.ts` — `TracesConfig` + `resolveTraces`
  resolve the explicit `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` gate, the parsed sampler ratio
  (`OTEL_TRACES_SAMPLER` / `OTEL_TRACES_SAMPLER_ARG`, out-of-range → boot-abort, as
  `resolvePerformance` does) and the optional `OTEL_BSP_SCHEDULE_DELAY` → `exportInterval`
- **Runtime**: `src/infrastructure/telemetry/observability-runtime.ts` — the `OtlpTracer.layer` tee in
  `buildLayer`, next to `OtlpLogger.layer`
- **Request edge**: the Hono handler dispatch in server assembly runs route handler `Effect`s through
  the observability runtime under `Effect.withSpan('http.server …', …)`; child spans open at the
  render / DB / automation / AI seams
- **Env knobs**: `OTEL_TRACES_SAMPLER` (default `parentbased_traceidratio`) + `OTEL_TRACES_SAMPLER_ARG`
  (ratio, low default when armed) — the sampling lever; `OTEL_BSP_SCHEDULE_DELAY` (ms) →
  `OtlpTracer.layer({ exportInterval })` — optional short flush so the E2E spec observes an export
  within its wait window (OtlpTracer defaults to a 5 s flush)
- **Test fixture**: `specs/fixtures/telemetry.ts` — `TelemetryCollector.parseOtlpTraces(body)` returns
  `{ resourceAttributes, spans }`, each span exposing `{ name, traceId, spanId, parentSpanId,
attributes }` (attributes collapsed to strings); the collector captures `/v1/traces` POSTs via the
  same generic request recorder as `/v1/logs` and `/v1/metrics`
- **E2E Specs**: `specs/cli/observability/tracing-export.spec.ts` (root span, child chaining, log↔trace
  correlation), `tracing-db-seam.spec.ts` (`OBS-TRACE-DB-*`), `tracing-ai-seam.spec.ts`
  (`OBS-TRACE-AI-*`) and `tracing-automation-seam.spec.ts` (`OBS-TRACE-AUTO-*`), in the same directory

---

## US-INFRASTRUCTURE-OBSERVABILITY-ERROR-REPORTED-ONCE: One failing request is one error event, whatever the dedup window

> **Status**: `[ ]` Not Started.

**As a** server operator who counts errors in a Sentry-protocol backend,
**I want to** receive one error event per failing request,
**so that** an issue's event count is the number of failures, not twice that, whatever deduplication window I set.

### How It Works

Two boundaries report a failure: the HTTP error handler (`compose-hono-app.ts`, `reportException(error, { method, url, headers })`) and the telemetry sink's `logError`-with-cause path (`telemetry-sink.ts`, `reportException(cause)`). The guard against "the same error object surfacing at two boundaries" is a `WeakMap` scoped to the dedup window (`error-reporter.ts`, `isDuplicateObject`), so with a window of a few milliseconds one failing request can reach the collector as two events. The default 60-second window folds them into one.

The object guard answers "is this the failure I already reported?", which does not depend on how often an operator wants identical repeats collapsed: it holds for the request, independently of `SENTRY_DEDUP_WINDOW_MS`. The window keeps its own job, collapsing distinct errors that look the same.

To see it, start a non-production server with `SENTRY_DSN` pointing at a collector and `SENTRY_DEDUP_WINDOW_MS=1`, then send one `GET /test/error`.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                            | Status |
| --------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | With `SENTRY_DEDUP_WINDOW_MS=1`, one failing request reaches the collector as exactly one error event                | [ ]    |
| _planned_ | With the same setting, two failing requests reach it as two events, so the short window still separates real repeats | [ ]    |
| _planned_ | The one event carries the request's method and URL, the context only the HTTP boundary has                           | [ ]    |

### Implementation References

- **Reporter and its two guards**: `src/infrastructure/telemetry/error-reporter.ts` (`isDuplicateObject`, `isDuplicateFingerprint`, `DEDUP_WINDOW_MS`)
- **HTTP boundary**: `src/infrastructure/server/compose-hono-app.ts` (the `onError` report)
- **Log boundary**: `src/infrastructure/telemetry/telemetry-sink.ts` (the `logError`-with-cause report)
- **The test route**: `src/presentation/api/pages/page-routes.ts` (`GET /test/error`, non-production only)
- **Existing error-reporting criteria**: `OBS-ERROR-*` above, spec `specs/cli/observability/error-reporting.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-SECURITY-EVENTS: Security events reach a SIEM

> **Status**: `[x]` Complete. Decision DEC-1393. Schema: `src/domain/models/process-env/telemetry/security-events.ts` (`parseSecurityEventsConfig`).

**As a** developer operating a deployed Sovrium app,
**I want to** have every sign-in, failed sign-in, key change and administrative action sent to my security tool over syslog or OTLP the moment I name it in the environment,
**so that** the team watching for intrusions sees this app beside the rest of the company's systems, with nothing secret in what it receives.

### How It Works

```bash
# RFC 5424 over TLS, facility authpriv
SOVRIUM_SECURITY_EVENTS_SYSLOG=tls://siem.atelier-marceau.example:6514
# and, or instead, an OTLP/HTTP logs endpoint, used as written
SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT=https://otel.atelier-marceau.example/v1/logs
SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS=authorization=Bearer abc123
```

- **The events**: every audit-log entry, under its action name, and `auth.sign_in.succeeded`, `auth.sign_in.failed`, `auth.sign_out`, `auth.password.reset`, `auth.two_factor.enabled`, `auth.two_factor.disabled`, `auth.api_key.created`, `auth.api_key.revoked` and `auth.network.refused` (a credential a network rule ignored).
- **What one carries**: its name, `success` or `failure`, the time, the account's id and email when there is one (for a failed sign-in, the address typed, cut at 320 characters), its role, the client address, the user agent cut at 256 characters, the surface and the request id. Never a password, a code, a token, a cookie, an API key, a session id, a request body or a record's values.
- **Syslog** messages are RFC 5424, facility `authpriv`, severity `notice` for a success and `warning` for a failure, `APP-NAME` `sovrium`, `MSGID` the event name, the fields as structured data; on `tcp` and `tls` each message is octet-counted (RFC 6587).
- **OTLP** records carry the event name as the body and the fields as attributes, under the same service identity as the log export; the stream is separate from `OTEL_EXPORTER_OTLP_*` and does not follow `LOG_LEVEL`.
- **Delivery never holds a request**: events are queued, at most 1,000, and sent in the background; when the destination does not answer, the newest are kept and the instance logs how many it dropped.
- **Refused at start**: a value that is not a URL, another scheme, a missing port, a header list that cannot be read. The message names the variable, never a header's value or a password in the URL.
- **Leaving the instance**: what reached the SIEM is the operator's record. Erasing an account erases it from the instance, not from the SIEM.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                              | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| OBS-SECURITY-EVENT-001 | With an OTLP endpoint set, a failed and a successful password sign-in each reach it as one record naming the event, the outcome, the account and the client address, and no record holds the password  | ✅     |
| OBS-SECURITY-EVENT-002 | With a syslog destination on TCP, the same sign-ins reach it as octet-counted RFC 5424 messages of facility authpriv, notice for the success and warning for the failure, with the event as message id | ✅     |
| OBS-SECURITY-EVENT-003 | An administrator banning an account and a person creating an API key each reach the SIEM as an event, and no event holds the key, a session id or a cookie                                             | ✅     |
| OBS-SECURITY-EVENT-004 | A destination that does not answer delays no sign-in, and a destination that cannot be read refuses to start naming the variable but never the header values or password it carries                    | ✅     |
| OBS-SECURITY-EVENT-005 | A `udp://` destination named by its hostname receives the sign-ins as RFC 5424 messages, as the same destination named by its address does                                                             | ✅     |
| OBS-SECURITY-EVENT-006 | A failed sign-in whose typed address holds a carriage return, a line feed and a null character reaches the syslog destination as one message with each of them escaped                                 | ✅     |
| OBS-SECURITY-EVENT-007 | Starting a two-factor enrolment sends no `auth.two_factor.enabled` event, and confirming it with a valid code sends exactly one                                                                        | ✅     |

#### Unit-level contracts (DEC-1412)

Unit tests of the publisher against a local listener hold these, where an E2E cannot place the fault:

- A `tls://` destination is written to only once its handshake is complete: a message given before then is sent after it, or counted as dropped when the handshake fails.
- A TCP or TLS write the socket accepts in part is completed before the next message is written; a message is never cut.
- A send that times out closes its socket and clears its timer.
- Each runtime owns its own publisher (DEC-1426): two instances in one process each send their own events to their own destinations only, and the network-refusal event reads the same runtime environment as the stream it joins.
- An audit event is streamed only once its entry is stored (`append` and `appendOrFail` alike); an entry the store refuses streams nothing.
- A `udp://` hostname lookup is bounded by the send timeout: a lookup that never answers counts the event as dropped.
- No security event is lost uncounted (DEC-1438): an event raised where no runtime's publisher is reachable is given the runtime's publisher or counted as dropped.

### Implementation References

- **Audit log**: `src/application/use-cases/admin/audit-log-emit.ts` (every entry is an event)
- **OTLP service identity**: `US-INFRASTRUCTURE-OBSERVABILITY-LOG-EXPORT` above
- **Network refusals**: `as-developer/security/network-access.md` (DEC-1374)
- **E2E Spec**: `specs/infrastructure/observability/security-events-reach-a-siem.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-METRICS-SCRAPE: Prometheus scrapes the server metrics with a token

> **Status**: `[x]` Complete. Decisions DEC-1561 (and its Amendments A1 and A2) and DEC-1750 (the runtime figures). Schema: `src/domain/models/process-env/telemetry/metrics-endpoint.ts` (`parseMetricsEndpointConfig`).

**As a** developer operating a deployed Sovrium app with Prometheus (or any scraper that reads its text format),
**I want to** point my scraper at `/api/metrics` with a token I set in the environment, and read the same request, database, automation and AI metrics the OTLP push carries,
**so that** I watch this app beside the rest of my systems without running an OTLP collector, while an instance where I set nothing has no metrics endpoint at all and nobody without the token can tell one exists.

### How It Works

```bash
# a secret of at least 32 characters, no spaces
SOVRIUM_METRICS_TOKEN=<a random secret of at least 32 characters>
```

```yaml
# prometheus.yml
scrape_configs:
  - job_name: atelier-books
    metrics_path: /api/metrics
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/atelier-books.token
    static_configs:
      - targets: ['books.atelier.example']
    scheme: https
```

- **Off by default.** Unset, empty or blank, `/api/metrics` answers 404 like any unknown address, and nothing is recorded for it. No new listening port is ever opened: the endpoint is on the app's own port.
- **One key.** The request must carry `Authorization: Bearer <token>`. Without the header, with another scheme, or with another token, it answers 404, never 401 or 403. A signed-in session or an API key opens nothing here, whether or not the app declares `auth`. The token is compared in constant time.
- **What it shows.** Every instrument of the _Metric Set_ table of the METRICS story, read from the same in-process registry the OTLP push reads: no instrument is added for the endpoint and none is left out.
- **The format.** Prometheus text exposition 0.0.4 (`text/plain; version=0.0.4; charset=utf-8`), never cached (`Cache-Control: no-store`). Dots in a name become underscores, a counter ends `_total` (`http_server_request_count_total`), each family has `# HELP` and `# TYPE` lines, and a histogram is its cumulative `_bucket` series by `le` up to `+Inf`, its `_sum` and its `_count`.
- **What a label may hold.** The bounded labels of the METRICS story's _Cardinality Discipline_ only: `method`, the route **template** (`/api/tables/:tableId/records/:recordId`, never the address a request used), `status`, `operation`, `table`, `automation`, `provider`, `model`, `type`, `le` on a bucket, `state` and `quantile` on the runtime figures below, and `class` on the admission figures (`own-action`, `page-load`, `background-refresh` or `export`). The OTLP `unit` attribute is not a label. No user id, email, session, record id, query string or secret appears anywhere in the exposition, the token included.
- **Its own requests are not counted.** A scrape, and a request to `/api/metrics` answered 404, records nothing, so the request rate it reports is the app's.
- **Push off, scrape on.** The HTTP instruments are recorded whenever the OTLP push OR the endpoint is on; with only the endpoint on, the counters still move.
- **Refused at start.** A token shorter than 32 characters or holding whitespace stops the start with a message naming `SOVRIUM_METRICS_TOKEN` and the rule, never the value.
- **The same answer as an unknown address.** Every refusal has the status, the body and the `Content-Type`, `Cache-Control` and `Vary` headers an unknown `/api` address answers with. Only `GET` serves: `HEAD` answers as on an unknown address, token or not.
- **Under the per-address limit.** A scrape counts against its address's `API_IP_RATE_LIMIT` budget like any `/api` request, and a client over it gets the 429 an unknown address gives, token or not. A scrape every 15 seconds spends 4 requests a minute.
- **Read once.** The token is read at start: changing it takes a restart.
- **Behind a preview gate.** With `SOVRIUM_PREVIEW_TOKEN` set, the preview gate answers the scrape before the endpoint does; a preview instance is not scraped.
- **Recorded.** The HTTP instruments are recorded only when the OTLP push or the endpoint is on; the database, AI and automation instruments are recorded always, and the endpoint shows them.

### Runtime figures (OBS-METRIC-SCRAPE-009, -010)

Six runtime instruments cover the heap, the garbage collector and the event loop, so a server slowly saturating shows it before its requests time out (DEC-1750). No key and no variable turns them on: they are recorded whenever the endpoint or the OTLP metrics push is on, and both read them. A heap snapshot is taken with `sovrium heap-snapshot` (`as-developer/cli/server-management.md`, CLI-SERVER-033 to -036).

| Instrument                | Prometheus name                                               | Kind    | Unit    | What it is                                                                                 |
| ------------------------- | ------------------------------------------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------ |
| `process.memory.rss`      | `process_memory_rss`                                          | gauge   | bytes   | The resident memory of the process, what a cgroup limit counts                             |
| `runtime.heap.size`       | `runtime_heap_size`                                           | gauge   | bytes   | The JavaScript heap kept after the last collection: a leak shows as this climbing          |
| `runtime.heap.capacity`   | `runtime_heap_capacity`                                       | gauge   | bytes   | The heap the runtime has reserved                                                          |
| `runtime.gc.cpu_time`     | `runtime_gc_cpu_time_total`                                   | counter | seconds | CPU spent by the garbage collector's threads. Linux only: absent elsewhere                 |
| `process.cpu.time`        | `process_cpu_time_total{state="user"\|"system"}`              | counter | seconds | CPU spent by the whole process, by state                                                   |
| `runtime.eventloop.delay` | `runtime_eventloop_delay{quantile="0.5"\|"0.9"\|"0.99"\|"1"}` | gauge   | seconds | How late the main thread got back to waiting work over the last minute; `1` is the longest |

- **Units** follow OpenTelemetry's semantic conventions. Names carry no unit suffix, like every other series here, so each `# HELP` line names the unit.
- **The longest delay is a quantile of its own.** One stall of a second among thousands of short samples never moves the 99th percentile; `quantile="1"` is what shows it.
- **Garbage-collector CPU is Linux only.** Linux gives CPU time per thread and macOS does not; a figure that read zero there would lie.
- **The figures come from the runtime**: resident memory and CPU time from the process, the heap from the JavaScript engine's own statistics, the collector's CPU from its threads, the delay from how late a timer due every few milliseconds fires, kept as a distribution over a rolling minute.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                                                                                                                      | Status |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| OBS-METRIC-SCRAPE-001 | With no token set, or a blank one, `/api/metrics` answers 404 with the body and headers of an unknown address, even to a request carrying a bearer token, while the app answers its other routes                                                                                                                                                                               | ✅     |
| OBS-METRIC-SCRAPE-002 | With a token set, `/api/metrics` answers 404 with the body and headers of an unknown address without an Authorization header, with a Basic credential, with the token in the address, with another bearer token and to a signed-in administrator's session, and answers 200 to the right bearer token                                                                          | ✅     |
| OBS-METRIC-SCRAPE-003 | After real page, record and API requests, the exposition is Prometheus text 0.0.4, never cached, with HELP and TYPE lines, the request counter as `_total` by method, route template and status, and the request and database histograms as buckets, sum and count                                                                                                             | ✅     |
| OBS-METRIC-SCRAPE-004 | With the OTLP push off and the endpoint on, three requests move the request counter by exactly three, and neither the scrapes nor a refused scrape add a series for `/api/metrics`                                                                                                                                                                                             | ✅     |
| OBS-METRIC-SCRAPE-005 | Every label of the exposition is one of the bounded names, no `unit` label appears, every route is a template, and the token, the account's id and email, and the record's address appear nowhere                                                                                                                                                                              | ✅     |
| OBS-METRIC-SCRAPE-006 | A token shorter than 32 characters, or one holding a space, refuses the start with a message naming `SOVRIUM_METRICS_TOKEN` and never the value                                                                                                                                                                                                                                | ✅     |
| OBS-METRIC-SCRAPE-007 | A client over its per-address limit gets from `/api/metrics`, with or without the right token, the 429 an unknown `/api` address gives it: the same body, the same `Content-Type`, and a `Retry-After`                                                                                                                                                                         | ✅     |
| OBS-METRIC-SCRAPE-008 | `HEAD` on `/api/metrics` answers as `HEAD` on an unknown address, even with the right token, and an API key, sent as `x-api-key` or as a bearer credential, opens nothing                                                                                                                                                                                                      | ✅     |
| OBS-METRIC-SCRAPE-009 | The exposition carries the resident memory, the heap kept after the last collection and the heap capacity as gauges in bytes, the process CPU time by `state` as a counter in seconds that only grows, the event-loop delay by `quantile` (0.5, 0.9, 0.99 and 1) as gauges in seconds, and on Linux the garbage collector's CPU time in seconds; each HELP line names the unit | ✅     |
| OBS-METRIC-SCRAPE-010 | After the server's main thread is held still for a second or more, the longest event-loop delay of the last minute reads at least that long, in seconds, while the median stays under a quarter of a second                                                                                                                                                                    | ✅     |

### Implementation References

- **Decision**: DEC-1561 (`docs/user-stories/decisions.md`); the runtime figures DEC-1750
- **Host memory and CPU readers**: `src/infrastructure/process/host-resources-live.ts`
- **Schema**: `src/domain/models/process-env/telemetry/metrics-endpoint.ts`
- **Instruments and registry**: `src/infrastructure/telemetry/metrics.ts` (read with `Metric.snapshot`)
- **Gate pattern**: `src/presentation/api/runtime/internal-scheduler-gate.ts` with `src/presentation/api/runtime/constant-time-equal.ts`
- **Recording condition**: `src/infrastructure/server/middleware/request-logger.ts` (records when the OTLP push or the endpoint is on)
- **Route**: beside `src/presentation/api/server/health-routes.ts`
- **Instrument set and labels**: `US-INFRASTRUCTURE-OBSERVABILITY-METRICS` above
- **E2E Spec**: `specs/infrastructure/observability/prometheus-scrapes-the-server-metrics-with.spec.ts`

---

## US-INFRASTRUCTURE-OBSERVABILITY-SERVER-TIMING: Server-Timing shows where a page spends its time

> **Status**: `[x]` Complete. Decisions DEC-1618 and DEC-1766 Amendment A1 (`queue`, `db` and `total` on API answers).

**As a** developer looking at a slow page of my Sovrium app in the browser,
**I want to** read, in the network panel's timing tab, how long the server spent reading data, running read endpoints and drawing the page,
**so that** I can tell which part is slow without setting up a trace backend, while a visitor who is not signed in learns nothing about how the app is built.

### How It Works

A page answer carries the standard [`Server-Timing`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Server-Timing) response header. Browsers show it in the network panel's timing tab, and a script can read it from `PerformanceNavigationTiming.serverTiming`.

```http
Server-Timing: total;dur=184.2, data;dur=121.7, readmodel;dur=96.3, render;dur=41.0
```

**Who sees what.** The header depends on who asks, because the detailed entries name the app's tables and endpoints:

| Caller                         | `Server-Timing` on a page answer                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| A visitor who is not signed in | none at all                                                                                                            |
| A signed-in person             | the phases only: `total`, `data`, `readmodel` (when the page read one) and `render`, each with a `dur` in milliseconds |
| A signed-in administrator      | the phases, plus one entry per table read and per read endpoint, whose `desc` names the table or the endpoint          |

**The phases.**

- `total`: the server's time for the whole answer, from the request arriving to the body being ready.
- `data`: the time spent reading the tables the page binds, for the page's own record and for its components.
- `readmodel`: the time spent on reads the server makes through a read endpoint (a page or component bound to `dataSource.system`). It is present only on a page that makes such a read.
- `render`: the time spent drawing the HTML once the data is read.

Each phase is a part of `total`, so none is longer than it. The detailed entries come from the reads the server already records for tracing: one per table read (`desc` holds the operation and the table) and one per read endpoint (`desc` holds the endpoint as configured, with its `:param` placeholders, never the values the request filled in).

**Which answers carry it.** Page answers: a full page, and the content-only answer an in-app navigation fetches. The data API (`/api/tables/...`) and the health route carry none by default. With `SOVRIUM_API_SERVER_TIMING=on`, a staging and load-test setting, an API answer to a caller carrying a session or an API key adds `queue` (the wait for a turn), `db` (the database's work) and `total`; a visitor's API answer still carries none.

**The setting.** One environment variable, read once at start:

| `SOVRIUM_SERVER_TIMING` | Effect                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| unset, or `phases`      | the default: phases for signed-in people, detail for administrators, nothing for visitors                |
| `detail`                | detail for every signed-in person (a staging instance, a team that wants it); visitors still get nothing |
| `off`                   | no `Server-Timing` header on any answer, administrators included                                         |

Any other value stops the start with a message naming `SOVRIUM_SERVER_TIMING` and the three accepted values.

**Why visitors get nothing, not even `total`.** A visitor's answer may be served from the page cache, and how long the server took is then a hint about what it holds. A total adds nothing the browser does not already show (the time to the first byte), so the header is left out entirely.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                      | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| OBS-SERVER-TIMING-001 | A signed-in person's page answer, full or content-only, carries `total`, `data` and `render`, each with a duration in milliseconds, and no phase lasts longer than `total`                                                                     | ✅     |
| OBS-SERVER-TIMING-002 | A page that reads its record through a read endpoint adds a `readmodel` phase for a signed-in person; a page bound only to a table has none                                                                                                    | ✅     |
| OBS-SERVER-TIMING-003 | An administrator's page answer adds an entry naming each table the page read and each read endpoint it called, the endpoint as configured with its placeholders, beside the phases                                                             | ✅     |
| OBS-SERVER-TIMING-004 | A signed-in person who is not an administrator gets the phases only: no entry and no description in the header names a table, an endpoint or a record                                                                                          | ✅     |
| OBS-SERVER-TIMING-005 | A visitor who is not signed in gets no `Server-Timing` header on a page answer, on the same pages where a signed-in person gets one                                                                                                            | ✅     |
| OBS-SERVER-TIMING-006 | With `SOVRIUM_SERVER_TIMING=detail`, a signed-in person who is not an administrator gets the detailed entries, and a visitor still gets no header                                                                                              | ✅     |
| OBS-SERVER-TIMING-007 | With `SOVRIUM_SERVER_TIMING=off`, no page answer carries the header, an administrator's included, while the same page carries it for her with the variable unset                                                                               | ✅     |
| OBS-SERVER-TIMING-008 | Any other value of `SOVRIUM_SERVER_TIMING` stops the start with a message naming the variable and the accepted values `phases`, `detail` and `off`                                                                                             | ✅     |
| OBS-SERVER-TIMING-009 | Only page answers carry the header: a records read and the health route answer an administrator without it, while a page answers her with it                                                                                                   | ✅     |
| OBS-SERVER-TIMING-010 | With `SOVRIUM_API_SERVER_TIMING=on`, an API answer to a caller signed in by a valid session or a valid API key carries `queue`, `db` and `total`, and a visitor's, or one whose session cookie or bearer resolves to nobody, carries no header | ✅     |

### Implementation Notes

- **Where the time comes from.** The page render already runs inside a `page.render` span (`src/presentation/api/pages/page-render-pipeline.ts`, `renderTracedPage`), and every table read inside a `db.query` span carrying its operation and table (`src/infrastructure/telemetry/db-query-trace.ts`). The header is built from the same timings, recorded for the request whether or not a traces endpoint is set, so turning tracing off does not turn the header off.
- **Who is an administrator** is decided by the engine's one authorisation evaluator, the same answer the console's admin gate gives; the header never adds a second notion of "admin".
- **Read once at start**, like `SOVRIUM_METRICS_TOKEN` (`src/domain/models/process-env/telemetry/metrics-endpoint.ts` is the pattern: a schema, a refusal sentence naming the variable, a parser the boot check calls before the port binds).
- **Never cached into another person's answer.** The header is set on the answer after the page cache has been consulted, and visitors (the only callers the page cache serves) get none, so a cached page can never carry one person's timings to another.

### Implementation References

- **Decision**: DEC-1618 (`docs/user-stories/decisions.md`)
- **Render span**: `src/presentation/api/pages/page-render-pipeline.ts`
- **Table-read span**: `src/infrastructure/telemetry/db-query-trace.ts`
- **Read-endpoint reads**: `src/presentation/api/runtime/page-endpoint-readers.ts`
- **Environment pattern**: `src/domain/models/process-env/telemetry/metrics-endpoint.ts`
- **E2E Spec**: `specs/infrastructure/observability/server-timing-shows-where-a-page-spends.spec.ts`
