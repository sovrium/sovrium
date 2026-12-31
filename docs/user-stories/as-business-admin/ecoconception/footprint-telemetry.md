# Footprint Telemetry

> **Feature Area**: Operations / Sustainability — RGESN-aligned environmental footprint telemetry
> **Schema**: _N/A — operator config lives in env vars (`ECO_\*`), not in any AppSchema field. See [ADR 013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) D2._
> **API Routes**: `GET /api/admin/footprint/overview`
> **Use Cases**: `src/application/use-cases/admin/get-footprint-overview.ts`
> **E2E Specs**: `specs/footprint/overview.spec.ts`
> **Pattern**: [docs/architecture/patterns/ecoconception.md](../../../architecture/patterns/ecoconception.md)

---

## Overview

Ecoconception is a **platform property**, not a feature: every Sovrium binary ships win-win engineering defaults, every CSS byte is justified, every AI call is routed to the lowest-carbon provider that can answer. Sovrium is performance- and comfort-first by default; the `ECO_*` levers that trade experience for a smaller footprint default to the experience-first setting and operators **opt _in_** to frugality (per [ADR 023](../../../architecture/decisions/023-performance-first-default-ecoconception-opt-in.md) D2, which supersedes ADR 013 D3). What operators need before opting in is **visibility**: which knobs are pulled, which providers are routing carbon-heavy traffic, which tables hold abandoned data.

This story covers the **measurement contract** — the `GET /api/admin/footprint/overview` endpoint that reports measured runtime consequence (bytes, CPU, cache), computed from local telemetry only (no third-party SaaS). The operator-facing **console surface** that renders this payload is a separate concern with its own story; the endpoint is the contract that surface consumes.

The endpoint is **read-only**. All eco levers are environment variables, set by the operator at boot, and re-read at request time so changes take effect without a restart. The endpoint's job is to report (a) what the current posture is, (b) what posture is achievable, and (c) which user stories or pattern-doc sections to consult to close the gap.

**Critical platform properties**:

- **Operator-controlled**, not customer-controlled — env vars (`ECO_*`), per [ADR 013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) D2.
- **Local-only telemetry** — no Google Analytics, no Plausible, no SaaS dashboards. The Sovrium binary computes everything from its own database and runtime metrics.
- **Every reported number is measured here** — a panel earns its place by reporting something this deployment computed. Product-level facts that are identical on every install (an RGESN evaluation, for instance) belong in published documentation, not in per-instance telemetry that implies local measurement.
- **Pattern-doc cross-links** — every panel includes a "Why this matters" link that anchors into [`docs/architecture/patterns/ecoconception.md`](../../../architecture/patterns/ecoconception.md) for remediation guidance.

---

## US-ECOCONCEPTION-FOOTPRINT-TELEMETRY: Operator-grade environmental footprint telemetry

**As a** business admin,
**I want to** read a footprint telemetry endpoint that reports my Sovrium app's measured environmental footprint,
**so that** I can self-evaluate against RGESN, justify carbon claims to stakeholders, and identify which env-var levers (`ECO_*`) to opt into next.

### GIVEN — admin signed in, reading the footprint overview endpoint

```
GET /api/admin/footprint/overview
Cookie: better-auth.session_token=...
```

### WHEN — server reads platform telemetry

The handler aggregates locally:

- The active `ECO_MODE` value (`balanced` default, or `strict` / `lenient`).
- The **effective** low-data posture and the input that decided it: an explicit `ECO_LOW_DATA_DEFAULT` (`source: "explicit"`), else `ECO_MODE=strict` resolving it to `on` (`source: "eco-mode"`), else the `off` default (`source: "default"`). An unrecognised `ECO_LOW_DATA_DEFAULT` is not an explicit choice and falls through to the next rung.
- The resolved AI provider **routing**: the active `precedence`, the `resolvedProvider` calls are actually routed to, and the `ollamaReachable` probe result that decided it.
- One row per eco **lever** — all eight of them — with the `effective` value in force and the `source` that decided it.
- The `X-Eco-Index` telemetry: the `currentGrade` (**nullable**), the cumulative `graded` count, the per-grade `histogram`, and the `meanBytes` the letters were computed from.
- The **page-cache** outcome counters: `hits` / `misses` / `bypasses`, the `hitRate` computed over cacheable renders only, the live occupancy (`entries` / `bytes`) against its `budgetBytes` ceiling, and the `evictions` / `refusals` that signal budget pressure.
- This process's own **runtime** figures: `cpuSeconds`, `rssBytes`, `uptimeSeconds`.
- The top 3 storage consumers, ranked by measured size, each citing the `measurement` source its byte count came from — plus the whole-database total as a separate `scope: "database"` figure.

The panels split into two kinds, and the console keeps them visually apart for the same reason this story documents them apart: `ecoIndexHeader`, `pageCache`, `runtime`, `topStorageConsumers` and `database` are **measured** by this binary, while `ecoMode`, `lowDataMode` and `levers` are **declared** by the operator. A declared value describes how the instance is configured, never what it emitted.

What each panel says, and what it does not:

- **Levers**: a lever is listed because something enforces it.
- **No RGESN score.** An RGESN evaluation is a **product-level** fact, identical on every install of a
  given version, so it belongs in published documentation.
- **`aiProviderMix.routing`** reports three facts the AI router computes and acts on. Reachability is
  established once and reused: the probe costs a 2s timeout against an unreachable endpoint, and this
  endpoint is `Cache-Control: no-store` on an admin page.
- **`ecoIndexHeader.currentGrade` is nullable.** There is no honest letter for "nothing graded yet", so
  the field is `null` until a response is graded, and `null` whenever `ECO_INDEX_HEADER` is off. The
  console renders `null` as an empty state, never as an `A`.
- **`pageCache`** reports what the cache did: outcome counters, occupancy against the byte budget, and
  the eviction and refusal pressure that says whether `ECO_PAGE_CACHE_MAX_MB` is too small. `hitRate`
  excludes bypasses, and is `null`, never `0`, with no cacheable render.
- **`runtime`** reports CPU seconds, resident memory and uptime as the raw INPUTS a carbon model needs,
  never a gCO2eq figure: the conversion needs a TDP and a utilisation model the binary cannot know on a
  shared vCPU (ADR 023 D6). `uptimeSeconds` is what makes the other two readable.
- **`lowDataMode`** reports the **resolved** posture and its **source**.

### THEN — dashboard renders its panels

```json
{
  "ecoMode": "balanced",
  "lowDataMode": { "effective": "off", "source": "default" },
  "ecoIndexHeader": {
    "enabled": true,
    "currentGrade": "B",
    "graded": 1247,
    "since": "2026-01-15T00:00:00Z",
    "histogram": { "A": 402, "B": 610, "C": 201, "D": 34, "E": 0, "F": 0, "G": 0 },
    "meanBytes": 84213
  },
  "pageCache": {
    "enabled": true,
    "hits": 892,
    "misses": 118,
    "bypasses": 237,
    "hitRate": 0.883,
    "entries": 118,
    "bytes": 9142300,
    "budgetBytes": 67108864,
    "evictions": 0,
    "refusals": 0,
    "since": "2026-01-15T00:00:00Z"
  },
  "runtime": {
    "cpuSeconds": 412.887,
    "rssBytes": 214958080,
    "uptimeSeconds": 86402.113
  },
  "aiProviderMix": {
    "routing": {
      "precedence": "local-first",
      "resolvedProvider": "openai",
      "ollamaReachable": false
    }
  },
  "levers": [
    { "name": "ECO_MODE", "effective": "balanced", "source": "default" },
    { "name": "ECO_LOW_DATA_DEFAULT", "effective": "off", "source": "default" },
    { "name": "ECO_INDEX_HEADER", "effective": "on", "source": "explicit" },
    { "name": "ECO_DESIGN_LAYER", "effective": "full", "source": "default" },
    { "name": "ECO_PAGE_CACHE", "effective": "on", "source": "default" },
    { "name": "ECO_PAGE_CACHE_MAX_MB", "effective": 64, "source": "default" },
    { "name": "ECO_AI_PROVIDER_PRECEDENCE", "effective": "local-first", "source": "explicit" },
    { "name": "ECO_FORM_ANALYTICS", "effective": "on", "source": "default" }
  ],
  "topStorageConsumers": [
    {
      "type": "table",
      "name": "audit_log",
      "bytes": 1782300000,
      "measurement": "pg_total_relation_size"
    },
    { "type": "bucket", "name": "uploads", "bytes": 942100000, "measurement": "storage_adapter" },
    { "type": "table", "name": "analytics_events", "bytes": null, "measurement": "unavailable" }
  ],
  "database": { "totalBytes": 4210800000, "scope": "database" },
  "telemetrySource": "local"
}
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-FOOTPRINT-OVERVIEW-001        | When `ECO_INDEX_HEADER=on`, every admin response carries an `X-Eco-Index: A`–`G` header computed from the response's transferred byte count using the EcoIndex grading table; the dashboard surfaces the `currentGrade` (last response's grade), `graded` (count since boot), and `since` timestamp, plus the per-grade `histogram` whose buckets sum to exactly `graded` and the `meanBytes` the letters were computed from                                     | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-002        | Dashboard surfaces the current `ECO_MODE` value (`strict` / `balanced` / `lenient`) plus the effective low-data mode and which input decided it: `lowDataMode: { effective, source }` where `source` is `explicit` / `eco-mode` / `default`. There is no `activatedSubKnobs` field                                                                                                                                                                               | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-003        | Dashboard reports the resolved AI routing — `precedence`, the `resolvedProvider` calls are actually routed to, and the `ollamaReachable` local-provider probe result that decided it; reachability is established once and reused rather than re-probed per request. There is no `byCarbonClass` field                                                                                                                                                           | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-004        | Dashboard ranks the top-3 storage consumers (mix of tables and buckets) by measured bytes, cites a measurement source per row (`pg_total_relation_size` / `sqlite_dbstat` / `storage_adapter` / `unavailable`), sorts unmeasured rows last (`bytes: null`, never coerced to `0`), and reports the database total separately as `database.totalBytes` with `scope: "database"`                                                                                    | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-005        | Dashboard lists every eco lever with its `effective` value and `source` provenance (`explicit` / `eco-mode` / `default`) — all EIGHT, including the two with no parser module in `src/domain/models/process-env/eco/`: `ECO_AI_PROVIDER_PRECEDENCE` (parser in `process-env/ai/`) and `ECO_FORM_ANALYTICS` (read inline, no parser). There is no `rgesn` panel                                                                                                   | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-006        | All telemetry is computed locally (PostgreSQL queries + in-memory counters); the response includes `"telemetrySource": "local"`; no outbound HTTP call to any third-party analytics / monitoring SaaS is made during the request — verified by network-spy assertion in the spec                                                                                                                                                                                 | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-007        | When `ECO_INDEX_HEADER=off` the dashboard reports `currentGrade: null` with nothing graded — never a letter it did not measure: the response carries no `X-Eco-Index` header, `graded` is `0`, every `histogram` bucket is `0`, and `meanBytes` is `null`                                                                                                                                                                                                        | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-008        | The page-cache counters agree with the `X-Render-Cache` header each render returned, and `hitRate` excludes bypasses from its denominator (`hits / (hits + misses)`); occupancy (`entries` / `bytes`) is published live, `budgetBytes` reflects the operator's `ECO_PAGE_CACHE_MAX_MB`, an ordinary admission counts as neither eviction nor refusal, and `pageCache.since` shares the one process-wide epoch with `ecoIndexHeader.since`                        | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-009        | With only bypassed renders the page cache reports `hitRate: null` rather than a measured zero — a bypass is never offered to the cache, so no rate exists to report — and nothing is stored (`entries: 0`, `bytes: 0`)                                                                                                                                                                                                                                           | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-010        | The runtime panel reports this process live — `uptimeSeconds` and `cpuSeconds` advance across requests rather than reporting a constant, `rssBytes` is a real resident size, and uptime is this process's rather than the host's                                                                                                                                                                                                                                 | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-011        | A JSON API response larger than the grade-A budget (2048 bytes) is graded on its real transferred size rather than awarded `A` for zero measured bytes — the spec measures an admin JSON body client-side, asserts the precondition that it exceeds the budget, and requires `X-Eco-Index` to equal the grade the threshold table implies for that count                                                                                                         | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-012        | The page-cache `bytes` figure is the UTF-8 size of the pages the cache serves: after one page written in French, Japanese and an emoji is served from the cache, `entries` is `1` and `bytes` equals the byte length of the body that hit returned, a number its character count does not match                                                                                                                                                                  | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-013        | After a crawl larger than the budget, the panel shows the cache doing its job: with `ECO_PAGE_CACHE_MAX_MB=1`, a home page revisited between each of six 300 KB articles leaves `bytes` within `budgetBytes`, `entries` at `4`, `evictions` at `3`, no refusal, `6` hits and `7` misses                                                                                                                                                                          | ✅     |
| ADMIN-FOOTPRINT-OVERVIEW-REGRESSION | Full operator journey across every footprint panel — declared posture, measured eco-index, page cache, runtime and storage: boot with `ECO_INDEX_HEADER=on`, `ECO_MODE=strict`, `ECO_AI_PROVIDER_PRECEDENCE=local-first`, `ECO_LOW_DATA_DEFAULT=on` → render pages anonymously → admin signs in → fetch `/api/admin/footprint/overview` → assert every panel reflects the env-var posture and the measured telemetry, including `lowDataMode.source: "explicit"` | ✅     |

### Implementation Notes

- **Env-var, not schema** — per [ADR 013](../../../architecture/decisions/013-ecoconception-as-platform-property.md) D2, eco config lives in environment variables. The dashboard reads `process.env.ECO_*` (re-read at request time, not boot-cached), so an operator can toggle `ECO_INDEX_HEADER` and see the panel change on the next refresh without restarting the server. Do NOT introduce any matching AppSchema fields under an `eco` namespace.
- **EcoIndex grading is content-aware** — the `X-Eco-Index` header is computed from the actual transferred byte count of the response (compressed), the DOM node count (for HTML responses), and the request count of the page that triggered this response (for sub-resources). The grading table maps to `A`/`B`/`C`/`D`/`E`/`F`/`G` thresholds defined in [`docs/architecture/patterns/ecoconception.md`](../../../architecture/patterns/ecoconception.md).
- **AI routing is resolved, not echoed** — `aiProviderMix.routing` reports the outcome of `resolveAiEcoRouting`, which is a **pure** function: reachability is a parameter, not something it probes. The caller owns the probe (`probeOllamaReachable`, a 2s-bounded `GET ${OLLAMA_BASE_URL}/api/tags`) and threads the boolean in. The footprint endpoint must therefore reuse an established reachability value rather than probing per request — a fresh probe would put a network round-trip on every admin dashboard load, behind a `no-store` endpoint. `resolvedProvider` can differ from what `precedence` alone would suggest: with `local-first` and a configured-but-unreachable Ollama, calls route to the configured cloud provider instead.
- **All eight levers are listed, and two of them hide** — the `levers` panel carries one row per eco lever with its `effective` value and `source`. Six have a parser module in `src/domain/models/process-env/eco/`; **`ECO_AI_PROVIDER_PRECEDENCE`** parses in `src/domain/models/process-env/ai/ai-eco-routing.ts` (an AI-routing concern that happens to be eco-controlled) and **`ECO_FORM_ANALYTICS`** has no parser at all — it is read inline as `env['ECO_FORM_ANALYTICS'] !== 'off'` in `src/infrastructure/process/env.ts`. Building the panel by enumerating the `process-env/eco/` directory yields six plausible-looking rows and silently drops two real levers, which is why the spec asserts the exact name set rather than a shape.
- **Top-3 storage is measured, and says so per row** — every row carries a `measurement` naming where its number came from: `pg_total_relation_size` for a Postgres table (includes indexes and TOAST), `sqlite_dbstat` for a SQLite table, `storage_adapter` for a bucket (`StorageService.getTotalBytes()`; local and bytea adapters answer from disk / DB, S3 from the bucket listing), or `unavailable` when the probe could not run. ADR 013 D6 Verification #4 requires the surface to cite its measurement source — a byte count with no stated origin is indistinguishable from a fabricated one.
- **`bytes: null` is not `bytes: 0`** — `null` means NOT MEASURED and always pairs with `measurement: "unavailable"`; `0` means MEASURED AND EMPTY and always pairs with a real source. The two are never interchangeable, so the top-3 sort is **null-aware**: measured rows descending, unmeasured rows last, never coerced to `0`. `dbstat` is a compile-time SQLite option — it ships in Bun's SQLite, but a self-hosted binary calling `setCustomSQLite()` may lack it, which is the case `unavailable` exists for.
- **`currentGrade` has no honest default** — the field is `null` until a response is graded, and `null` whenever the lever is off. Two gates enforce it: the tracker initialises to `null`, and the panel builder re-nulls the letter when `ECO_INDEX_HEADER` resolves to `off` (otherwise a stale letter from a previous ON period would be presented as current). Because both gates protect the same value, an HTTP-level spec cannot isolate either one; the spec pins the observable pair instead — the absent `X-Eco-Index` header together with `graded: 0` — and the tracker's own initial state is covered by its unit test.
- **The histogram is asserted as an arithmetic identity, not a shape** — its buckets must sum to exactly `graded`. That single identity is what separates a histogram the middleware increments from one that is allocated, published, and never written to.
- **`meanBytes` is the letters' only basis, and it is measured, not read off a header** — the grader prefers `Content-Length` when the response carries one, but most Hono responses do not: `c.json()` sets `content-type: application/json` and no `content-length`, `c.text()` sets neither, and Bun writes the wire's `Content-Length` downstream, after the middleware has already graded. The wire header is therefore never evidence of what the grader saw. The fallback **buffers the body and measures it**, gated on an allowlist of textual content types (`text/html`, `text/plain`, `text/css`, `text/xml`, `text/javascript`, `application/json`, `application/xml`, `application/javascript`, plus any `+json` suffix) — measured as `arrayBuffer().byteLength`, not `text().length`, since the latter counts UTF-16 code units and under-counts every multi-byte payload by up to a full grade. **The gate is an allowlist deliberately, and must stay one**: bucket file downloads return `c.body(bytes, …)` with no `Content-Length`, so a denylist ("buffer everything but SSE") would pull multi-megabyte downloads into memory just to compute a letter. Responses OUTSIDE the allowlist — live SSE streams and binary downloads — record `0` bytes and grade `A`. **ADMIN-FOOTPRINT-OVERVIEW-011 pins the measurement** from the header side: it measures an admin JSON body client-side, asserts as a precondition that it exceeds the 2048-byte grade-A budget, and requires `X-Eco-Index` to equal the grade that byte count implies. The `meanBytes` assertion in -001 is a second, independent guard on the same measurement path from the panel side — asserted strictly `> 0`, since every response graded before that read is JSON, and a mean of exactly `0` is the signature of a grader that measures nothing.
- **`hitRate` excludes bypasses, and `null` is not `0`** — `hits / (hits + misses)`. A bypassed render was never offered to the cache, so folding it into the denominator reports a failing cache that was never consulted, and the resulting number is plausible, which is what makes it dangerous. With no cacheable render at all the rate is `null`: with `hits: 0` every bypass-inclusive arithmetic collapses to the same `0`, so refusing to report a rate is the ONLY thing that distinguishes a correct panel from a bypass-counting one.
- **The page-cache occupancy is PUSHED, and that is load-bearing** — `entries` and `bytes` describe a `Ref<Map>` the telemetry module cannot see, so the cache service publishes them from inside the update that produced the new map. The invariant that keeps the mirror honest is that the cache has exactly TWO state mutators (`setCachedPage`, `clearPageCache`) and both publish. A third mutator added without that call would leave the console confidently reporting entries the cache no longer holds. Serving a page from the cache moves it to the most-recently-served end of the eviction order, but changes neither `entries` nor `bytes`, so a read is not a third mutator of what the panel reports. `bytes` counts the UTF-8 bytes the cache holds, which is also what it serves; the budget bounds those bytes, not the size of the whole process.
- **One epoch, three counters** — `ecoIndexHeader.since`, `pageCache.since` and the interval behind `runtime.uptimeSeconds` all derive from a single process-wide boot epoch, so a rate read from one panel is comparable with a count read from another. If they diverged, every cross-panel reading an operator makes would be wrong by an amount nothing on the page discloses.
- **Runtime is reported as inputs, never as gCO2eq** — see ADR 023 D6. `rssBytes` is excluded from any monotonicity claim in the specs: memory legitimately falls when the collector runs, so asserting a direction there would be asserting a GC schedule rather than a measurement.
- **The database total is its own scoped figure** — `database.totalBytes` with `scope: "database"` reports the whole-database size and is never attributed to a table row. Folding a database-wide total into a per-table row is the same class of lie as a fabricated per-table byte count.
- **No outbound network calls** — enforced by the spec via a network-request spy. Any call to a non-`localhost` host during request handling fails the test. This guarantees the "no third-party SaaS" platform property at the test boundary.

### Implementation References

- **Pattern**: [`docs/architecture/patterns/ecoconception.md`](../../../architecture/patterns/ecoconception.md)
- **Decision**: [`docs/architecture/decisions/013-ecoconception-as-platform-property.md`](../../../architecture/decisions/013-ecoconception-as-platform-property.md)
- **Use Case**: `src/application/use-cases/admin/get-footprint-overview.ts`
- **Route Handler**: `src/presentation/api/admin/footprint-overview.ts`
- **EcoIndex middleware**: `src/infrastructure/server/middleware/eco-index-header.ts`

---

## Regression Tests

| Spec ID                               | Workflow                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `ADMIN-FOOTPRINT-OVERVIEW-REGRESSION` | Full footprint-overview journey across every panel: boot with four `ECO_*` env vars set plus an unreachable local AI provider → render pages anonymously so the measured panels have real outcomes → admin sign-in → `GET /api/admin/footprint/overview` → assert the declared posture, the eco-index distribution, the page-cache tally against `X-Render-Cache`, the live runtime figures, and the storage provenance all populate from env-var posture and local telemetry | ✅     |

---

## Coverage Summary

| User Story                           | Title                                            | Spec Count               | Status   |
| ------------------------------------ | ------------------------------------------------ | ------------------------ | -------- |
| US-ECOCONCEPTION-FOOTPRINT-TELEMETRY | Operator-grade environmental footprint telemetry | 13 @spec + 1 @regression | Complete |
| **Total**                            |                                                  | **14 tests**             |          |
