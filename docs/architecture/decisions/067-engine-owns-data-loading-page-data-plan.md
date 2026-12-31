# ADR 067: The Engine Owns Data Loading, Through a Page Data Plan

**Status**: Proposed
**Date**: 2026-11-24 · amended 2026-12-08 (A1, from ADR-073) · amended 2026-12-16 (A2, as built: the reads a page left out go after load in one batch; DEC-1863 point 5)
**Decision Makers**: Architecture Review
**Related**: [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) (the parent principle, "the schema declares the business; the engine owns the mechanics"; this record is one of its cases) · [ADR-068](./068-write-refresh-contract-and-engine-navigation.md) (the write side and navigation) · [ADR-023](./023-performance-first-default-ecoconception-opt-in.md) (win-win defaults carry no switch) · [ADR-054](./054-authorization-verdicts-as-application-use-cases.md) (one authorisation evaluator) · [ADR-059](./059-page-weight-island-preload-and-css-attribution.md) (page weight) · [ADR-065](./065-process-roles-and-the-durable-run-queue.md) (cache invalidation across processes) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) (code steps in workers) · [ADR-039](./039-config-stability-on-0x.md) D2o (why a SQL view is never served) · [ADR-005](./005-authorization-strategy.md) Alternative 3 · [ADR-047](./047-e2e-architecture-in-process-binary-and-gated-ci.md) · `docs/architecture/patterns/page-data-plan.md` · `.claude/rules/data-loading.md`

> **How paths are written here.** A path starting with `src/` or `scripts/` exists today. A path
> written WITHOUT that prefix (`application/use-cases/pages/`) is planned: it is the home this
> record assigns, checked with `bun run scripts/drift/check-layout.ts --explain`, and it does not
> exist until its wave lands.

---

## Context

Two apps can be slow for opposite reasons, from one root: nothing in the engine plans a page's
reads as a whole.

- **A page bound to an automation used as a read model** (through `dataSource.system`) waits for the
  whole automation before its first byte. A code step that makes tens of sequential record calls
  pays the full per-row shaping and the permission queries on each, so the page takes seconds.
- **A page whose sidebar click reloads the document** re-evaluates every script, then each island
  makes its own request. A config author turns client navigation off when server-only sidebar
  entries go stale after an in-page swap.

What the code does today, verified 2026-11-24:

- **Data resolution is spread over render resolvers** in the presentation layer:
  `src/presentation/render/resolve/data-source-resolver.ts`, `data-source-rows.ts`,
  `nested-list-batch.ts`, `page-system-record-binding.ts`.
- **A system source is read through a loopback HTTP request**:
  `src/infrastructure/egress/system-rows-fetcher.ts` dispatches to the app's own handler
  (`src/application/ports/services/app-self-dispatch.ts`), which runs the automation in a fresh
  worker (`src/application/use-cases/automations/action-handlers/code-step-worker.ts`).
- **Islands fetch after mount**, one request per question. They share one query client
  (`src/presentation/islands/runtime/query-client.ts`) and merge identical requests in flight
  (`src/presentation/islands/runtime/coalesced-read.ts`), but different questions stay separate.
  A KPI the server drew is read a second time by its island
  (`src/presentation/render/resolve/drawn-island-content.ts`,
  `src/presentation/islands/kpi/use-kpi-aggregate.ts`).
- **The in-app navigation partial is a full render with the shell cut away**
  (`src/presentation/api/runtime/content-partial.ts`): it saves bytes, never server time.
- **Signed-in pages are never cached.** The page cache (`src/application/ports/services/page-cache.ts`)
  answers anonymous requests only, and nothing records which writes make a cached answer wrong.
- **The realtime change feed** (`src/application/ports/services/record-change-feed.ts`) announces
  every committed record write, but nothing uses it to keep a cache exact.
- **The render is `renderToString`**, there is no `Server-Timing`, and the Content-Security-Policy
  carries no `script-src` because server rendering still emits inline scripts
  (`src/docs/operations/security-hardening.md`).

The config already declares every read a page makes. The engine therefore has everything it
needs to plan them; today it leaves that design to the config author, and both apps measured
show the cost.

## Decision

### D1 — The principle: the config says what, the engine decides how and when

A page's config describes what it shows. How and when its data is read, refreshed, cached,
prefetched and navigated is the engine's decision alone. **No loading, refresh, cache, prefetch
or navigation-mode key enters the schema**: no run-on-load flag, no delay, no manual batch, no
refresh mode, no stale time. The guard against a new one is the parent programme's enforcing
drift gate, `Infrastructure Key Census` (it refuses infrastructure-shaped option names unless
allow-listed). The four keys that carried this design today (`dataSource.refreshMode`,
`onSuccess.refetch`, the sidebar's `clientSideNavigation` and `trackNavigation`) are removed by
the ADR-039 no-deprecation exception entry the parent programme writes; this programme fills its
"Landed" column.

The principle is a standing rule (CLAUDE.md "Data loading"), not an entry in
`docs/architecture/laws/`, which catalogues external named laws. It is a case of Tesler's Law:
the complexity does not disappear, it moves from every config author into one engine.

### D2 — The plan is compiled at boot, in the domain

At boot, each page's bindings compile into a **page data plan**: every read the page makes
(tables, views, filters, aggregates, record pages, nested lists, read models), which reads depend
on the route, the caller or another read, and which reads to the same table can merge. The
compiler is a pure function of the decoded config, total over every binding kind, in
`domain/models/app/pages/data-plan/` (exhaustive dispatch, as
`docs/architecture/patterns/total-dispatch-and-error-classification.md` describes). The same pass
compiles the **region → read-set map** ADR-068 D5 uses: each server-drawn region, by stable id,
with the tables it reads.

### D3 — The plan runs once per request, as the caller, through ports

The runner is an application use-case in `application/use-cases/pages/` (the first `pages`
directory under `application/`). It reads only through ports: the record and aggregate read
use-cases (which apply ADR-054's verdicts), `TableSource` (ADR-064), a `ReadModelRunner` and the
`ReadSetCache` (decided in [ADR-070](./070-read-set-cache-and-identity-stamp.md)). It never makes a loopback HTTP request: `system-rows-fetcher.ts` leaves
the render path. Parallel reads state their width (`Effect.all` with `concurrency`,
`docs/architecture/patterns/bounded-database-fan-out.md`). Every binding has a timeout and an
`Effect.fn` span. E1 to E6 apply as written: the runner returns an `Effect` with its requirements
declared and never runs or provides a layer.

The plan exposes its **depth**: the number of dependent database round trips on its critical
path. Depth is deterministic, so it is gated (D10) where time is not.

### D4 — Two phases: the head decides the status, sections stream

The **head phase** holds everything that decides the status code: visibility, authentication and
a page-level record. It completes before the first byte. A missing or unreadable page-level
record answers 404 (anti-enumeration, S1); one whose read fails or times out answers 503 with the
page shell and a Retry region. A 503 comes only from a failed read, never from an empty result,
so it reveals nothing about existence. This resolves GitHub #943 without a new key.

**Section reads** run after the first byte. A section read that fails becomes an in-section,
retryable error: the status is already sent and never changes.

### D5 — Streaming inside today's renderer

> **Superseded as built (2026-11-27).** The render was not moved to `renderToReadableStream` and
> no `<template>` is placed by a script: the page is drawn whole and cut into parts sent in
> document order. See "As built: a page sent in parts" below; the paragraph that follows is the
> design as first written.

The render moves from `renderToString` to `renderToReadableStream` in `src/presentation/render/page/`
(the only home allowed `react-dom/server`). The shell streams first; each section arrives when its
data is ready, as an inert `<template>` the existing external runtime script places. **No new
inline script is added**, so the Content-Security-Policy debt does not grow. Islands keep mounting
with `createRoot`: seeding (D6) fills the query cache; React does not hydrate. The anonymous page
cache and `sovrium build` consume a buffered stream. Focus management and the live-region
announcement are kept (ADR-058). React Server Components are not adopted.

### D6 — One page-level data payload seeds the islands

The plan's answers reach the browser once, in one page-level JSON block keyed by query key,
replacing per-island copies in `data-island-props`. Each island seeds the shared query client
from it on mount and does not fetch at mount for data the server drew. The KPI and list double
reads, and #915's duplicated props, end there. The payload is weighed by the page-weight ceilings
of the ADR-059 amendment.

### D7 — The batch read endpoint carries the remaining island reads

Reads made after load (interaction reads, and the derived re-reads of ADR-068 D4) go through one
endpoint, `POST /api/reads`: a list of reads, each in the shape of an existing GET, answered by
key. Same permissions as each GET; every entry counts against the caller's read limit; at most 50
entries; an unauthorised entry is a 404 entry. The contract is
`domain/models/api/tables/batch-reads.ts` with a route-fold row `reads → tables` in
`eslint/layout.ts` (a new `api/reads/` directory fails the layout gate); the route is
`presentation/api/tables/batch-reads.ts`; the use-case `application/use-cases/tables/run-batch-reads.ts`.

### D8 — The partial runs only the destination's plan

The in-app navigation partial runs only the destination page's plan and region, never the full
render, and streams like a page. It carries the shell regions only the server can draw (sidebar
entries gated by visibility, the current mark). Its contract, region addressing and the
navigation layer that consumes it are ADR-068 D5 to D8.

### D9 — Prefetch on intent

Hovering or focusing a same-app link for 65 ms, or touching it, fetches the destination's partial
and keeps it for 30 s. A prefetch carries `Sec-Purpose: prefetch`; the server may answer 204 when
the destination's plan would run an uncached read model; prefetches count toward the per-caller
limits. Skipped under `Save-Data` and low-data mode. No switch: ADR-023 D3 keeps win-win
behaviour native.

### D10 — Budgets are an architectural commitment: counts gated, clocks reported

For a signed-in page at the 75th percentile:

| Measure                                       | First target | Final target                          |
| --------------------------------------------- | ------------ | ------------------------------------- |
| Time to first byte, page without a read model | ≤ 0.5 s      | ≤ 0.3 s                               |
| Time to first byte, page with a read model    | ≤ 3 s        | ≤ 0.5 s on a cache hit, shell ≤ 0.3 s |
| Click to settled                              | ≤ 1 s        | ≤ 0.3 s when prefetched               |
| Data requests after load                      | ≤ 2          | 0 to 1                                |

Always: no data read twice; decoded HTML ≤ 150 KB; read-model failures ≤ 1 per 100 runs.

What is deterministic is gated: requests after load, planned keys refetched by the browser,
decoded HTML bytes, props bytes, modulepreload count, SQL statements per request, plan depth. What
depends on the machine is reported: time to first byte, click to settled, cache-hit time to first
byte, worker start-up. The rule follows the measured lessons of `scripts/harness/load-statistics.ts`
and `docs/architecture/testing-strategy/22-wall-clock-assertions.md`: a wall-clock threshold on a
shared runner fails on the machine, gets muted, and is then worse than absent. Production p75 is
read by the fleet's performance roll-up, which belongs to the hosting infrastructure, not to this repository.

### D11 — Measurement: Server-Timing and the performance check

A `Server-Timing` header is built from the request's spans. An anonymous response carries none.
A signed-in page answer carries coarse phases; per-binding detail is shown to an administrator,
or to everyone signed in when the operator sets `SOVRIUM_SERVER_TIMING=detail`; `off` removes the
header. Binding and read-model names are config internals, and a hit-or-miss timing is a side
channel. The tracer is `src/infrastructure/telemetry/server-timing-tracer.ts`,
the middleware `src/infrastructure/server/middleware/server-timing-header.ts`, the setting
`src/domain/models/process-env/telemetry/server-timing.ts`. Only page answers carry it (a full
page, its partial, a mounted console page), never the data API.

The performance check (`bun run perf:check`, harness under `scripts/harness/`, contract in
`.claude/rules/data-loading.md`) boots synthetic app shapes with generic names, on the compiled
binary, on SQLite and PostgreSQL. Counts mode compares against a shrink-only baseline; timed mode
reports.

### D12 — "No GraphQL" is scoped to the page data path

GraphQL is not how pages get data (see "Alternatives refused"). A GraphQL read API for outside
clients remains possible (ADR-061 accepted its dependency); if built, it resolves through the same
read use-cases and verdicts, never its own authorisation. That keeps ADR-005 Alternative 3 true.

## Gates

| Gate                                                                                                        | Enforces                                                                                                                                                                                                 | Kind                                                                                      | Starts as                                                                  |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Data Plan Coverage                                                                                          | D2, D3: every data-bearing component type and binding kind is classified; a planned one has a compiler case and a unit in the read bound; a not-planned one names its home; the loopback door stays shut | drift check (`scripts/drift/check-data-plan-coverage.ts`) + the compiler's unit contracts | enforcing                                                                  |
| No loopback reads in render                                                                                 | D3                                                                                                                                                                                                       | ESLint rule `sovrium/no-loopback-read-in-render`                                          | enforcing with an empty suppression list; held empty by Data Plan Coverage |
| Server-Timing presence and redaction                                                                        | D11                                                                                                                                                                                                      | unit test, E2E spec, `Effect Span Census`                                                 | enforcing                                                                  |
| `perf:check --counts` against `scripts/baselines/perf-budgets.json`                                         | D6, D7, D10: requests after load, planned keys refetched, decoded HTML, props bytes, modulepreloads, SQL statements per request, plan depth                                                              | harness + budget verdict, CI                                                              | enforcing, shrink-only                                                     |
| `perf:check --timed`                                                                                        | D10 clocks                                                                                                                                                                                               | harness                                                                                   | report-only: weekly, on dispatch, release preflight                        |
| `Infrastructure Key Census`                                                                                 | D1                                                                                                                                                                                                       | drift check, owned by the parent programme                                                | enforcing when that programme lands it                                     |
| Bounded fan-out (`sovrium/no-unbounded-promise-fanout`), the `sovrium/*` Effect rules, `Effect Diagnostics` | D3                                                                                                                                                                                                       | exist                                                                                     | (none needed)                                                              |

## Alternatives refused

Each states the evidence that would reopen it.

- **GraphQL as the page data path.** The config is already a fixed, server-known set of queries:
  persisted queries by construction. GraphQL would add a second schema to keep in step with the
  AppSchema, authorisation in every resolver and cost limits against hostile queries, and does
  nothing for read models or navigation. _Reopens_ on a product requirement for client-composed
  page queries the plan cannot express.
- **A browser database with sync** (a replica per user in the browser, streamed changes). Every
  serious system computes the replica per user on the server; for Sovrium that means turning row
  rules, field permissions and computed fields into a replication stream on two database engines,
  and revoking data already on a device. _Reopens_ when step 2's measurements show the remaining
  click-to-settled is network round trips on small, rarely-permissioned tables, and then only as
  an opt-in over the same query cache.
- **React Server Components.** A rewrite of the render pipeline; streaming (D5) takes the useful
  part. _Reopens_ on none expected.
- **HTML morphing as the architecture** (Turbo, htmx, LiveView style). A different server model;
  region swap plus prefetch (ADR-068) takes the useful part, with no dependency. _Reopens_ when
  region swap measurably loses state that morphing would keep.
- **Materialised views and PostgreSQL-only maintenance** (`pg_ivm`, logical replication) as the
  core. PostgreSQL only while SQLite is the default, and no row or field grant can be applied to
  their output (ADR-039 D2o). _Reopens_ only as an accelerator of the PostgreSQL path behind the
  same port.

## Consequences

- Faster pages on upgrade with no config change; the four keys the engine now
  owns are removed, a breaking change of 0.48.0.
- Data reading moves from presentation resolvers to an application use-case; the resolvers become
  consumers of plan answers (`docs/architecture/patterns/render-time-component-expansion.md`).
- A read model written as an automation keeps working and gets cheaper (caller resolved
  once per run, no shaping the code did not ask for, successful read-only runs aggregated rather
  than one history row per page view); its future is decided in [ADR-071](./071-declarative-read-models.md) ("declarative read models, and what becomes of `dataSource.system`": it keeps working, `sovrium validate` hints at a `readModels` entry, and no deprecation is scheduled).
- ADR-050 D1 (one fresh worker per code step) is unchanged unless the performance check measures
  start-up over 50 ms at p95 in the compiled binary.

## Refinements from DEC-1670 (2026-11-26)

From the product decision that fixes what a reader and an author observe of D2, D3, D6 and D8
(DEC-1670). They narrow this record; none reverses it.

- **D5's "no new inline script" holds, and the payload is not one.** DEC-1670 puts the page data
  payload in `<script type="application/json" id="sovrium-page-data">`. A `<script>` element whose
  type is `application/json` is a data block: the browser never executes it, and a
  Content-Security-Policy `script-src` does not govern it, so it adds no executable inline script
  and no CSP debt. Every `<` inside it is written as the JSON escape `<`, so no value can
  close the element. Any inline-script counter, test or gate written for D5 (the
  streamed `<template>`s, the placement runtime) counts executable scripts only and must exclude
  `type="application/json"`, or the payload reads as the debt D5 forbids.
- **D6's carrier is the last child of `main#main-content`, not the head.** The block travels with
  the region the in-app navigation partial swaps (ADR-068), so a destination's islands start from
  its payload after navigation as on a first load; a block in the head would be dropped by the
  partial. Its keys are the GET the island would send (path, then its query parameters sorted by
  name), the same key a `POST /api/reads` entry carries, so each entry is exactly that GET's
  answer for that reader. An island whose answer is in the payload carries no copy in its
  `data-island-props`.
- **D6 has a ceiling: 64 KiB of payload per page.** Entries are added in page order; an entry that
  would bring the payload over 64 KiB is left out, as is every failed or timed-out answer. The
  islands whose answers were left out read them after load **together, in one `POST /api/reads`**
  (D7), so the fallback costs one request, never one per island, and no element shows less. The
  ceiling is an engine constant, not a key (D1): it keeps the decoded page inside the page-weight
  ceiling of the ADR-059 amendment (150 KB decoded HTML on the portal shape).
- **D2's merge is narrower than "reads merged per table".** Two planned reads merge only when they
  ask the same rows (same table or view, filter, sort and window); they may differ in fields, and
  the merged read asks for the union, judged for the reader on the union. Reads that differ in
  rows stay separate reads within the plan's stated width: nothing is read wide and split in
  memory. The one merge across rows is the nested list (one read narrowed to the parent rows
  drawn).
- **D3's runner leaves no loopback in render.** `sovrium/no-loopback-read-in-render` freezes the
  render path's loopback sites, now none; `Data Plan Coverage` holds the
  compiler to the schema's binding kinds from the commit that creates
  `domain/models/app/pages/data-plan/`.

## As built: the page data plan (2026-11-27)

Each line cites the ruling that fixed it (DEC-1670 by point, DEC-1650 by amendment) and replaces
the design notes above wherever the two differ. D4 and D5 (two phases, the page sent in parts)
are recorded in the next section; D8 (the destination-only partial) is not built.

**Compile (D2).**

- **A read bound per page, compiled at boot.** `pageReadBound`
  (`src/domain/models/app/pages/data-plan/read-bound-service.ts`, pure) counts, from the config
  alone, the distinct reads a page can plan: each plan-capable element at its place, with its side
  reads (a grid switcher's views list, a figure's sparkline), the templates its references place
  counted per placement, capped at 50. It never depends on the reader, the route values or the
  rows; a config reload recompiles it. Nothing is learned or kept per reader, address or path
  (point 38.1, 38.6).
- **What is planned.** A grid's first page (its own table or a view, and the view a switcher opens
  on, with the views list), a KPI's aggregate and its sparkline's grouped aggregate, a chart's
  grouped aggregate, a board's first read, a list's first page, and a KPI or chart bound to a
  system endpoint with no placeholder left (points 19, 22). The manifest is `DATA_PLAN_COVERAGE`
  (`data-plan/coverage.ts`).
- **What is not planned yet.** A grouped grid and a grid read as a feed; an element bound to a
  control (`bindTo`, `sharedFilter`); a grid over a system endpoint; a switcher whose opening view
  is decided in the browser; a KPI or chart reduced from records in the browser; gallery, tree,
  spreadsheet, comments, a graph or a matrix over tables. Each is a
  `not-planned` entry that says why.
- **What is decided, not deferred.** The event calendar, the timeline, the map and the message
  scroller read at mount (their first window is the reader's clock, time zone or viewport); a
  control's options are read when the reader opens it; a drawer reads its record on open
  (point 19).

**Run (D3).**

- **Admission before the draw, release after it.** On each request of a page whose bound is above
  0, the runner (`src/application/use-cases/pages/run-page-data-plan.ts`) reserves the bound
  against the reader's read budget, all of it or none, before anything is read or drawn, as a
  batch admits its entries. Once the page is drawn it hands back the units no read used: the
  bound less the distinct reads dispatched (point 38.2, 38.4). A refused admission still answers
  `200`: the page is drawn once, its planned elements in their loading state, with an empty block
  (point 38.5).
- **The page is drawn once.** There is no dry render and no second draw, whatever the admission's
  outcome (point 38.3; the fourth pass drew twice, which Amendment 4 removed).
- **One deadline; a cut read is discarded, not cancelled.** The plan has one deadline, five
  seconds from its start, at a width of six. It ends the plan's wait, never a read: a read not
  answered by then is left out of the block and its late answer discarded, while its statement
  runs to its end (points 20, 25).
- **In-process reads, one source of identity.** Every planned read is the `GET` its island would
  send, answered in process by the app's own read route through the caller dispatch the batch
  shares, as the reader the page's own request resolved. The render's own-API reads (a system
  source's rows, a view's page and total, the record a page is named by) go the same way
  (`src/presentation/api/runtime/page-endpoint-readers.ts`). Identity is resolved once per
  request; a page drawn without a session reads as a visitor, its credentials stripped
  (points 12, 15). The loopback reader is deleted.
- **A shared row count.** A grid's first page and a figure counting the same rows, under the same
  filter, for the same reader, are one statement within a plan run (point 39).

**Carry (D6).**

- **The block's ceiling is 64 KiB**, entries added in page order; an answer over it is left out
  and read after load in one `POST /api/reads` (point 7). The 150 KB decoded-HTML target the
  design notes quote is withdrawn (point 37).
- **Refusals are carried.** A `4xx` other than `429` travels in the block with the status and body
  the reader's own `GET` answers, and its island starts from it. A `5xx`, a `429`, a redirect and
  a read past the deadline are left out (point 18).
- **Rows are carried once, compact.** A planned read of a list, a grid or a board asks the fields
  its element draws (`fields`) with `envelope=lean`, the server draws the first page from that
  same answer, and the island names the same fields on every later read. Two elements asking the
  same rows ask the union of their fields; a field name a reader may not read through her views
  never reaches her page (points 23, 29, 32, 40).
- **A refused batch is shown.** When the budget refuses the batch a page falls back to (`429`),
  each widget leaves its loading state for the rate-limited notice with a Retry, and the page asks
  again once on its own after `Retry-After`, through one batch (DEC-1650 Amendment A2).

**The static build's exemption.** `sovrium build` is the app's own process: its pages are neither
counted at the per-address ceiling nor charged a read budget, recognised by the in-process mark
the build puts on each page it dispatches. Each page's plan runs as a visitor and its block is
embedded; a static site has no API, so an entry left out stays empty (points 11, 34).

**Measured at the close** (compiled binary, SQLite and PostgreSQL alike, three identical runs,
`bun run perf:check --counts --dialects sqlite,postgres`): against the acceptance of point 37,
gated on the page's second load by the same process and session.

| Shape and page | Statements, warm (ceiling) | Statements, cold (reported) | Decoded HTML bytes (ceiling) | `/api` requests after load |
| -------------- | -------------------------- | --------------------------- | ---------------------------- | -------------------------- |
| portal, home   | 15 (20)                    | 23                          | 263,490 (267,264)            | 0                          |
| CRM, dashboard | 17 (19)                    | 26                          | 100,458 (101,376)            | 0                          |
| CRM, pipeline  | 10 (10)                    | 10                          | 47,972 (48,128)              | 0                          |

The pipeline is loaded after the dashboard by the same process, so its first load is not a fresh
process's first request: its cold count equals its warm one. A cold count depends on what the
process served before, which is why it is reported and never a ceiling.

The byte column is the data plan's own measurement. Since the row-events merge (2026-11-27),
every signed-in page that reads a table also carries the inline page-connection script, 1,674
bytes: the three pages measure 265,164, 102,132 and 49,646 bytes, and DEC-1670 point 40 holds
the two CRM ceilings at 102,400 and 50,176 until `APP-PAGES-ROW-EVENTS-020` takes the script
out of the document, when they return to 101,376 and 48,128
(`docs/infrastructure/testing/performance-check.md`).

**Gates as built.** `Data Plan Coverage` is enforcing: classification, a planned kind's compiler
case and non-zero read bound, a not-planned kind's home from a closed list, the empty suppression
list of `sovrium/no-loopback-read-in-render`, and the absence of the loopback reader's module.
The performance check gates warm statements (`sql-statements-document-warm`) and reports cold
ones (`sql-statements-document-cold`); the eight `mustReturn` ceilings of `portal-islands/load`
are closed at 0.

## As built: a page sent in parts (2026-11-27)

D4 and D5. The full table is in
[page-data-plan.md](../patterns/page-data-plan.md) ("As built: a page sent in parts").

- **The render still produces strings.** The page is drawn once with a mark in each late
  section's place, and each late section is drawn on its own at the same position
  (`src/presentation/render/page/page-sections.ts`). `react-dom/server`'s stream API is not used.
- **The document is cut, in document order** (`src/presentation/api/pages/page-parts.ts`): at
  each mark and at the end of the main region. A part is plain HTML the browser draws where it
  arrives. There is no `<template>`, no placement script and no new inline script, so D5's
  constraint on the Content-Security-Policy debt holds by construction. A mark is matched inside
  an opening tag only, with the request's nonce, and is never sent.
- **Who and when.** Only a signed-in reader's whole document, and only when it is not ready
  within 50 ms of its frame (`FIRST_PART_WAIT`,
  `src/application/use-cases/pages/draw-page-parts-with-plan.ts`); otherwise the page is answered
  in one piece, as before. A visitor's page, a content-only partial, a static build's page and
  the console's are always sent whole: the anonymous page cache and `sovrium build` never see a
  stream.
- **A late section** is a top-level component of the main region whose rows the server draws from
  a system source, outside the header, the footer and the leading banners, and holding nothing
  that decides the status. A page that declares its own main region has none.
- **D4 holds as written**: the head phase settles the status and the headers before the first
  byte; a refused or redirected page, or one whose own record read failed, is answered whole;
  `HEAD` runs the head phase alone. A section's read gives up at 8 s and draws its error in
  place; a section not drawn in 9 s is sent as its own failure with a Retry.
- **Islands** of a part start when it arrives: the island runtime's module is named in the first
  part, each part ends with its own data block, and `islands/runtime/arriving-parts.ts` (a lazy
  chunk of 994 B, loaded only by a page sent in parts) joins it to the page's block.

## Amendment A1 (2026-12-08): closed content unread; a stated width; from ADR-073

**Status of this amendment: as designed** (ADR-073 D2, D7).

- **D1 widened.** The principle gains its second half: the server computes every answer a reader
  sees and the browser never derives one from rows it holds (ADR-073 D1, a candidate; its count corrections are `[now]`, `DL1.2`).
- **D2 and D3: closed content is not planned at first paint.** The plan compiled at boot holds no
  read of a closed panel of an addressed tab set; the server draws the addressed panel open, and
  opening another asks for that panel alone, as a region (`DL3.6`). Today the closed panels are
  read and drawn, then stripped (`src/presentation/render/resolve/data-source-resolver.ts`), and
  opening a tab fetches the whole page
  (`src/presentation/islands/disclosure/tabs-lazy-panels.ts`). `Data Plan Coverage` gains a
  deferral column per container type. Literal tab sets, dialogs and sheets follow (ADR-073 D2).
- **D3: the width is stated everywhere a page reads.** The plan's width (6, with a 5 s deadline,
  `src/application/use-cases/pages/run-page-data-plan.ts`) becomes one engine constant for the
  whole page; the streamed draw (`src/application/use-cases/pages/draw-page-parts-with-plan.ts`)
  and the render resolvers state theirs against it, so the draw no longer multiplies the plan's
  width (`SC2.4`, `DL3.4`).
- **D9 (prefetch on intent)** is unchanged here; its read-ahead limits (none on a metered
  connection, paused while the instance refuses load) are written after the decision point.

## Amendment A2 (2026-12-16): the reads a page left out go after load in one batch; DEC-1863 point 5

**Status of this amendment: as built.** It narrows how D7 and
the carry of D6 ("read after load in one `POST /api/reads`") are kept on a slow device; the ruling
and its measurement are DEC-1863 point 5 in `docs/user-stories/decisions.md`.

- **The batch waits for every widget that still owes a left-out read.** Before, the batch after
  load stayed open only while a KPI or a chart was mounting, so under load a grid's read and a
  chart's read went out as two requests a few milliseconds apart. Now, after load, the reads of
  every answer the page's data block left out go in one batch: it stays open while an island
  still owes one, at most 1 s from the first read an island asked of the page (the horizon the
  server's own wait uses), looked at again every 16 ms (`OWED_WAIT_MS`, `OWED_LOOK_MS`,
  `src/presentation/islands/runtime/batched-read.ts`). An island owes a read when its host names a
  planned read (`data-planned-read`) the block left out while the block may still seed it
  (`leftOut`, `src/presentation/islands/runtime/seed-page-data.ts`), it has asked none of its
  planned reads, and its component has not committed (`data-island-ready`). A widget that asks
  after the 1 s goes alone. A write flushes the batch at once (`pageReads.flush`): a write's
  re-read never waits for an owed island.
- **What the wait costs.** The first widget's rows wait at most for the last widget to start, a
  few milliseconds on a fast device and up to the 1 s bound on a slow one; one request instead of
  two is what the server's capacity is counted in. A test that reads the batch's answers must wait
  for the batch on state (the owed hosts ready, or the request sent), never on a fixed delay.
- **Open, not decided here** (product questions raised at the build's audit, for
  `product-specs-architect`):
  1. whether an interaction read made within the first second (a reader who sorts before a slow
     island has committed) waits for an owed island that never commits, up to the 1 s bound, or
     goes at once. As built, it joins the open batch and waits;
  2. whether a host held back until it is seen (an island below the viewport) or an island showing
     its error fallback counts as owed. As built, both count until the bound, because neither has
     committed.
- **Budget, for whoever comes next.** `Island Payload Budget` passes at 265,999 B eager against
  its 266,000 B ceiling: 1 B of headroom, so the next eager byte fails that gate and gets its
  trim-before-raise review there (`scripts/drift/check-island-payload-budget.ts`).

## Review

**Review date**: 2027-05-24.
