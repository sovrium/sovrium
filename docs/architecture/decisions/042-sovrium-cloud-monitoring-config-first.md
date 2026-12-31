# ADR 042: Monitoring Is App Config, the Engine Gains Only Generic Primitives

**Status**: Proposed. The engine primitives have shipped.
**Date**: 2026-10-09
**Decision Makers**: Founder, `repo-toolchain-architect`
**Related**: [Sovrium Cloud Runs a Fleet of Single-App Instances (ADR-041)](./041-sovrium-cloud-fleet-systemd-per-app.md), [Monetization — Free Self-Host, Paid Hosting & Services (ADR-020)](./020-monetization-free-selfhost-paid-hosting.md) — D1, every engine primitive below ships free, [The Business Apps Leave the Engine Repository (ADR-038)](./038-business-apps-leave-the-engine-repo.md), [Placement Architecture (ADR-034)](./034-placement-architecture-one-derivable-home-per-file.md) — D3, [Console Logging Policy (ADR-008)](./008-console-logging-policy.md) — the hand-rolled emitter, [Per-app security baseline](../patterns/per-app-security-baseline.md)

---

> **Scope of this record.** Which generic primitives the binary gained so that a monitoring app can
> be written in config, and why no monitoring subsystem was built into it.

---

## Context

A Sovrium app reports its errors, traces, uptime and logs to a separate tracker. **A Sovrium app
can be that tracker**, so an operator reads monitoring in the product they already use and
self-hosters get it for free, provided what it needs is a capability of the engine and not a
private feature.

Three facts bound the shape before any option is compared.

1. **The emitters already speak two open protocols.** The binary reports errors and transactions as
   hand-rolled Sentry envelopes and exports logs as OTLP/HTTP JSON (D2 lists the files). Any
   receiver that speaks those two protocols is a drop-in; the binary needs no change to point at a
   new one, only a different DSN and endpoint.
2. **Most of the product is already expressible as config.** Tables with json / long-text /
   datetime / select / relationship fields, row- and field-level permissions, `webhook` and `cron`
   triggers, `http/*`, `record/*`, `data/aggregate`, `crypto/hash`, `email/send`, `state/increment`,
   and pages built from `table`, `filter-bar`, `kpi`, `chart`, `code` and `timeline`: together they
   cover issues, events, monitors, checks, alert mails and every list and detail view.
3. **Some things config genuinely could not do** (D1's G1–G7): receive a non-JSON body on a standard
   ingest path, compute a percentile, bucket a chart below a day, hard-delete old rows on a schedule,
   read how long an HTTP step took and why it failed, search a large text column through an index,
   and keep a machine-written table out of the activity log.

## Decision

### D1 — Monitoring is app config; the engine gains seven generic primitives

The monitoring product is **configuration of an app** — its tables, automations and pages — and
nothing else. There is **no engine-native `monitoring` subsystem**.

The engine gains only what Context fact 3 says config cannot express, and each gap is shaped as a
**generic capability any app benefits from**, never a monitoring feature. That is the standing rule
to challenge every new primitive and prefer extending an existing field: an ingest protocol is a
webhook option, a percentile is an aggregate function, retention is a table property. The shapes
below are the ones first sketched; the schema and the manual hold what shipped. G7 shipped as a
per-table key and was removed since: the entries every table keeps are the changed fields, which
answers the same cost without an option.

| #   | Generic capability                         | Why config cannot today                                                                                                                                                                | Indicative shape                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | **Protocol ingest on the webhook trigger** | Webhook paths are fixed at `/api/automations/:name/webhook` (`src/presentation/api/automations/routes.ts`); bodies are JSON-only; the raw body is never exposed; no DSN-style key auth | `protocol: 'sentry' \| 'otlp-logs' \| 'otlp-traces' \| 'otlp-metrics'` on the webhook trigger — the engine mounts that protocol's standard paths (`/api/<project>/envelope/`, `/v1/logs`), accepts NDJSON and gzip; `auth: { type: 'projectKey', table, keyField }` resolves the caller to a row exposed as `trigger.project`; normalised `trigger.data.{events,transactions,logs,spans}`; 429 with `Retry-After`; a 25 MiB body cap; a **self-ingest loop guard** (an ingest request emits no transaction and reports no error; see D2) |
| G2  | **Percentiles and sub-day buckets**        | No p50/p95 anywhere; the smallest chart bucket is `day`; relative filters are day-granular                                                                                             | `function: 'percentile'` + `percentile: N` in the aggregate API, chart aggregate and `kpi`; `interval: 'minute' \| 'hour'`; `$now-1h` / `$now-24h` tokens; PostgreSQL `percentile_cont`, SQLite an ordered offset                                                                                                                                                                                                                                                                                                                        |
| G3  | **Table retention**                        | `record/batchDelete` soft-deletes and caps at 10 000 rows; automation runs are never pruned                                                                                            | `tables[].retention: { field, days }` — a hard delete by a daily sweep modelled on `src/infrastructure/scheduling/register-activity-log-retention.ts`; `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS`; a trigger-level `history: 'minimal'`                                                                                                                                                                                                                                                                                                     |
| G4  | **Step metadata**                          | An `http/get` that times out or fails DNS produces no output, so neither latency nor failure reason is readable                                                                        | `steps.<x>.durationMs` on every step; `http/*` emits `error.kind` (`timeout \| dns \| connection \| tls \| http`) and `response.status`, with `continueOnError` unchanged                                                                                                                                                                                                                                                                                                                                                                |
| G5  | **Indexed long-text search**               | `?q=` is a substring scan; `fullTextSearch` is `rich-text` and PostgreSQL only; `searchEngine: 'fts'` validates but is not dispatched                                                  | make the reserved `fts` real for `long-text` — SQLite FTS5, PostgreSQL `tsvector` + GIN — wired to `?q=` and the page `search` binding                                                                                                                                                                                                                                                                                                                                                                                                   |
| G6  | **Per-key webhook rate limit**             | Webhook rate limits are keyed by IP only (`src/presentation/api/automations/webhook-rate-limit.ts`)                                                                                    | `rateLimit.per: 'ip' \| 'project'`, plus an ingest budget **outside** the per-IP `/api/*` ceiling (D2) — delivered inside G1                                                                                                                                                                                                                                                                                                                                                                                                             |
| G7  | **Per-table activity-log opt-out**         | Every record write also writes an activity-log row, which the spike measured as the largest single cost of an ingest (D2)                                                              | a per-table (or per-write) opt-out of the activity log — added by the G1 spike                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

What a non-monitoring app gets from each: G1 receives any Sentry-SDK or OpenTelemetry client — a
mobile app, a third-party service — not only another Sovrium; G2 serves any latency, price or
duration distribution; G3 serves any log, event or audit table with a legal or cost horizon; G4
serves any integration that has to tell a slow partner from a dead one; G5 serves any notes, ticket
or document table; G7 serves any high-volume table written by a machine rather than a person,
where the activity log would only repeat the row. A gap that cannot be phrased this way does not
enter the engine.

**This is data, not config.** An ingest endpoint writes rows; it never touches the receiving app's
configuration. The ban on config mutation over HTTP (ADR-022 D2, as restated by ADR-041 D2) is
untouched, and this ADR adds no amendment to ADR-022.

### D2 — The binary's emitters are untouched; the receiver speaks their protocols

What leaves the binary today, and stays exactly as it is:

| Signal       | Env gate                                                                   | Transport                                                                                                                                                                                                                    | Implemented in                                                                                                                                                |
| ------------ | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Errors       | `SENTRY_DSN` (+ `SENTRY_ENVIRONMENT`)                                      | Sentry envelope, `POST <host>/api/<project>/envelope/`, NDJSON, `x-sentry-auth`; one event per POST, 3 s timeout, 429 back-off; cause chain ≤ 5 with `{filename,function,lineno,colno,in_app}` frames and a scrubbed request | `src/infrastructure/telemetry/error-reporter.ts`, `src/infrastructure/telemetry/sentry-envelope.ts`, `src/infrastructure/telemetry/error-chain.ts`            |
| Transactions | `SENTRY_DSN` + `SENTRY_TRACES_SAMPLE_RATE`                                 | The same envelope, item `transaction`: `METHOD /templated/:route`, `contexts.trace`, flat `spans[]`, `measurements.db.queries`                                                                                               | `src/infrastructure/telemetry/sentry-envelope.ts`, `src/infrastructure/telemetry/performance-middleware.ts`, `src/infrastructure/telemetry/span-collector.ts` |
| Logs         | `OTEL_EXPORTER_OTLP_ENDPOINT` (+ `/v1/logs`), `OTEL_EXPORTER_OTLP_HEADERS` | OTLP/HTTP **JSON** `resourceLogs` with `service.name`, `service.version`, `deployment.environment`, `traceId`/`spanId`, redacted attributes                                                                                  | `src/infrastructure/telemetry/observability-runtime.ts`, `src/infrastructure/logging/logger.ts`                                                               |
| Health       | —                                                                          | `GET /api/health` (`?probe=db` answers 503 when degraded)                                                                                                                                                                    | `src/presentation/api/server/health-routes.ts`                                                                                                                |

A receiving app declares a webhook trigger with `protocol: 'sentry'` for errors and transactions and
one with `protocol: 'otlp-logs'` for logs, both with `auth: { type: 'projectKey' }` against a table
column holding each sender's ingest key. **Moving an app from one receiver to another is therefore a
DSN change**, never an engine change.

`specs/fixtures/telemetry.ts` is the executable description of both formats and doubles as the ingest
fixture: its telemetry server can spawn a real emitter pointed at a booted receiver, so the receiver
is proven against the emitter's actual bytes, never a hand-written sample.

**Three constraints a spike established** (Evidence), binding on the implementation:

- **(a) The self-ingest loop is unbounded unless the guard covers transactions.** An ingest app
  whose own DSN points at itself turned **one** envelope into about **65 events per second**,
  indefinitely: every ingest request emits a transaction, which is ingested, which emits a
  transaction, and `reportTransaction` has no dedup. (The error path stopped after two hops only
  because the reporter's fingerprint dedup happened to catch it.) The engine therefore sets a
  **request-scoped ingest flag** on every protocol route, and three places honour it: the trace
  middleware (no transaction), the server's `.onError` in
  `src/infrastructure/server/compose-hono-app.ts`, and the `logError` path in
  `src/infrastructure/telemetry/telemetry-sink.ts` (log locally, never report). A path check is not
  enough once routes are configurable.
- **(b) The per-IP API ceiling covers the ingest route.** `API_IP_RATE_LIMIT` (default 1200 per
  minute, shared with every other `/api/*` call) applies to `/api/<project>/envelope/`, and apps
  hosted on one machine leave through one address. They would share 20 envelopes per second, and the
  emitter then mutes **all** telemetry for the `Retry-After` window. G6 therefore gives ingest its
  **own per-project budget outside that ceiling**; per-project limiting alone is not enough.
- **(c) Storage is about 14 KB per envelope, of which the event is 3 KB.** The rest is bookkeeping:
  activity log 3.9 KB, run steps 3.6 KB, run row 3.5 KB. Retention (G3, with a trigger-level
  `history: 'minimal'`) and G7 are therefore prerequisites of receiving at volume, not later
  optimisations.

Two smaller findings: authentication copies the asynchronous `session` pattern
(`resolveWebhookCaller` in `src/presentation/api/automations/webhook-caller.ts`), because
`runWebhookAuth` in `src/presentation/api/automations/webhook-auth.ts` is synchronous; and the
receiver decodes a **lax** schema (other Sentry SDKs send more levels and fields than Sovrium's
emitter), with the emitter's stricter types checked against it in a unit test (D3).

### D3 — The wire model lives in `src/domain/models/api/automations/`; no `telemetry` slug

Today the Sentry wire shapes are TypeScript interfaces private to the emitter
(`SentryStackFrame`, `SentryExceptionValue`, `SentryEvent`, `SentrySpan`, `SentryTransaction` in
`src/infrastructure/telemetry/sentry-envelope.ts`). Once a receiver exists, the same bytes have two
readers, and two copies of a wire shape drift. So the shapes **move** and become **one shared wire
model**, decoded by the receiver and imported by the emitter:

- **Home**: `src/domain/models/api/automations/ingest/` (`sentry-envelope.ts`, `otlp-logs.ts`) as
  Effect Schemas, with the emitter's interfaces derived from them (`Schema.Type`) so the
  emitter's encoding and the receiver's decoding cannot disagree. The emitter keeps its builders and
  imports only types; the move must leave its output byte-identical, which the `cli/observability`
  E2E domain proves.
- **Why that directory.** Layout rule 4 (`.claude/rules/layout.md`) sends a wire shape to
  `domain/models/api/<slug>/`, and under that prefix a directory name is decided by the **URL
  segment** of the endpoint whose contract it holds (`SLUG_ALIAS_EXEMPT_PREFIXES` in
  `eslint/layout-policy.ts`: `models/api/health/` was `GET /api/health`; since the 2026-10-30
  wire-contract slug rule that contract lives at `models/api/server/health.ts`). The ingest contract is a
  **webhook trigger's** contract: the protocol is declared on the trigger, served by
  `src/presentation/api/automations/`, and its decoded output is `trigger.data`. Its paths
  (`/api/<project>/envelope/`, `/v1/logs`) carry no fixed segment of their own to name a directory
  after. `automations` is the one name both authorities agree on.

**Ruling: no new `telemetry` slug.** It was weighed and refused, for three concrete reasons:

1. **It would name neither a feature nor a URL.** `telemetry` is not an `AppSchema` property, not a
   feature an operator configures (the operator configures a webhook trigger), and not a segment of
   any ingest URL. Under `models/api/` it would fail the URL authority; as a slug it would be a
   second spelling of the trigger concept.
2. **A slug is global.** `SLUGS` in `eslint/layout.ts` governs every slug-keyed directory in `src/`
   and costs five synchronised edits (rulebook, boundaries pattern, policy row, fold note, test). One
   wire-model pair does not pay for a vocabulary word the other 21 slugs would have to make room for.
3. **The name is already in use where it is accurate.** `src/infrastructure/telemetry/` is an
   infrastructure AREA (the emitter adapts an external system) and
   `src/domain/models/process-env/telemetry/` holds the DSN env shape. Both are correct where they
   are; neither needs a slug.

A fourth protocol or a telemetry feature with its own config key would reopen this; nothing in this
programme does.

### D4 — Scope

**Performance** is transaction groups with count, average, p50 and p95, plus trends over time. Spans
stay sampled inside the transaction row. **No span waterfall and no N+1 detection.**

## Evidence

Verified against the source tree of v0.34.1 on 2026-10-09.

| Claim                                                                                     | Where it was read                                                                                                                                         |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The emitter is hand-rolled, pure, and POSTs to the DSN's envelope path with a 3 s timeout | `src/infrastructure/telemetry/sentry-envelope.ts` header; `POST_TIMEOUT_MS = 3000` in `src/infrastructure/telemetry/error-reporter.ts`                    |
| The Sentry wire shapes are emitter-private interfaces                                     | `SentryStackFrame` … `SentryTransaction` exported from `src/infrastructure/telemetry/sentry-envelope.ts`                                                  |
| Webhook paths are fixed per automation                                                    | `/api/automations/:name/webhook` in `src/presentation/api/automations/routes.ts`                                                                          |
| Webhook auth knows no per-row key                                                         | the `auth` union in `src/domain/models/app/automations/trigger/webhook.ts` (`bearer`, `apiKey`, `basic`, `hmac`, `session`)                               |
| The smallest chart bucket is a day                                                        | the interval list in `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts`                                                     |
| No percentile aggregate exists                                                            | `src/domain/models/api/tables/aggregate.ts`; the only "percentile" in the domain is a comment saying the admin overview omits it                          |
| `searchEngine: 'fts'` is reserved, not dispatched                                         | `src/domain/models/app/pages/search-overview.docs.md`, "What `searchEngine` selects"                                                                      |
| A daily retention sweep already exists to model on                                        | `src/infrastructure/scheduling/register-activity-log-retention.ts`                                                                                        |
| `models/api/` directories are named by URL segment                                        | `SLUG_ALIAS_EXEMPT_PREFIXES` and `SINGLETON_EXEMPT_PARENTS` in `eslint/layout-policy.ts`; `models/api/health/`, `models/api/session/`, `models/api/scim/` |
| `telemetry` is not a slug                                                                 | `SLUGS` in `eslint/layout.ts` (22 entries); `check-layout.ts --explain` on both candidate homes                                                           |

### The ingest spike (2026-10-09)

Run on a laptop with SQLite under `bun run` (development mode, not the
compiled binary).

**End to end: proven.** A real `sovrium start` with `SENTRY_DSN` set sent its errors and
transactions to a second Sovrium app. That app's `protocol: 'sentry'` webhook automation
authenticated the key against `apps.ingest_key`, exposed the row as `trigger.project`, and wrote the
rows with `record/create`.

**Measurements.** Parse cost was **0.03–0.29 ms per envelope**: negligible next to the database.
Each load run lasted 20 s, half events (about 2.2 KB) and half transactions (about 0.6 KB):

| Rate | Dispatch                  | HTTP latency (ms)          |
| ---- | ------------------------- | -------------------------- |
| 50/s | off (parse and auth only) | p50 8, p95 64              |
| 10/s | on                        | p50 16, p95 93             |
| 25/s | on                        | p50 15, p95 157            |
| 50/s | on, warm                  | p50 100, p95 638, p99 1021 |

Runs averaged **5.8 ms**, and the run queue was empty when every load run ended, so one run per
envelope keeps up for throughput. Server memory went from 640 to 730 MB. The 50/s p99 is close to
the emitter's 3 s abort, so 25/s is the comfortable SQLite figure. Storage was about 14 KB per
envelope (D2 c), and the self-ingest loop ran at about 65 events per second (D2 a).

## Consequences

**Positive**

- **Self-hosters get the primitives free.** They ship in the public binary (ADR-020 D1); anyone can
  build the same monitoring app from config, and point any Sentry or OpenTelemetry client at it.
- **No emitter change.** Pointing an app at another receiver is an environment change, reversible by
  setting the old DSN back.
- **The wire format has one definition**, shared by the emitter and the receiver.

**Negative / trade-offs**

- **An app cannot report its own death.** A receiver watching itself needs a check from outside it.
- **No dual-send.** One DSN per app means comparing two receivers is sequential, app by app.
- **Less depth than a dedicated tracker in performance.** No span waterfall and no N+1 detection (D4).

## Alternatives considered

1. **An engine-native `monitoring` subsystem** (built-in tables, routes and UI). Rejected: it would
   put a product inside the interpreter, give every self-hosted binary a feature its config never
   asked for, and duplicate what tables, automations and pages already do. Config
   first.
2. **Rely on a separate error tracker only.** Rejected: a second stack to operate beside the app.
3. **A hosted tracker.** Rejected on sovereignty and licence.
4. **Change the emitter to post plain JSON to an ordinary webhook.** Rejected: it would break every
   self-hoster who points the binary at Sentry, GlitchTip or an OTLP collector today, and couple the
   binary to one receiver.
5. **A new `telemetry` slug for the wire model.** Rejected in D3.

## Review

Review by **2027-04-09**, or earlier at the first of: a request for span waterfalls or N+1 detection;
a fourth ingest protocol; any proposal to move monitoring into the engine.

## References

- `src/infrastructure/telemetry/sentry-envelope.ts` — the wire shapes D3 moves
- `src/presentation/api/automations/routes.ts` — where G1 mounts the protocol paths
- `specs/fixtures/telemetry.ts` — the executable description of both formats
- `.claude/rules/layout.md` rule 4; `eslint/layout.ts` `SLUGS`; `eslint/layout-policy.ts` `SLUG_ALIAS_EXEMPT_PREFIXES` — D3
