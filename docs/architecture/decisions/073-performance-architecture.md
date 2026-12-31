# ADR 073: Performance Architecture: the Server Computes, the Instance Refuses and Recovers

**Status**: Proposed. D1, D6, D8 and D10 are candidates.
**Date**: 2026-12-08
**Decision Makers**: Architecture Review
**Related**: [ADR-067](./067-engine-owns-data-loading-page-data-plan.md) (amended here, A1) · [ADR-068](./068-write-refresh-contract-and-engine-navigation.md) (amended here, A3) · [ADR-070](./070-read-set-cache-and-identity-stamp.md) (amended here) · [ADR-074](./074-sqlite-reads-off-the-server-thread.md) (SQLite reads off the server's thread) · [ADR-065](./065-process-roles-and-the-durable-run-queue.md) (automations) · [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) · [ADR-023](./023-performance-first-default-ecoconception-opt-in.md) · [ADR-020](./020-monetization-free-selfhost-paid-hosting.md) D1 · [ADR-039](./039-config-stability-on-0x.md) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) · `.claude/rules/data-loading.md` · `.claude/rules/server-capacity.md` · `docs/architecture/patterns/admission-and-cancellation.md` · `docs/architecture/patterns/performance-checklist.md`

> **How paths are written here.** A path starting with `src/` or `scripts/` exists today. A
> rule id (`SC2.1`, `DL3.6`) is defined in the rule file named by its prefix (`SC`:
> `server-capacity.md`, `DL`: `data-loading.md`) and nowhere else; this record states the
> decision, the rule file states the line an agent applies.

---

## Context

The data-loading programme (ADR-067 to ADR-071) gave the engine the decision of how and when a
page reads. This record decides the rest: what happens when many people read at once, how much of a
large page is read before anyone opens it, and which SQL shape a computed read compiles to. The
forces:

- **SQLite has one connection on the server's thread** (`src/infrastructure/database/drizzle/sqlite-serialized-client.ts`),
  so the length of one statement is the wait of the next.
- **A server that never refuses slows everyone.** Capacity needs a bound, a deadline that stops the
  work, and a browser that waits instead of asking again.
- **The shape of a read decides its cost.** A lookup that joins a computed view pays for the whole
  view; a total or a window computed on the base table pays for an index range.
- **A batch must not cost statements per row.**
- **Closed content has no reader yet**, so reading it is waste.
- **An answer computed in the browser is an answer over the rows it holds**, not over the table.
- **Every parallel read needs a stated width**, or one page can hold the pool.

The product owner fixed the promise the engine is built to (the acceptance of the programme, not
a measured capacity), in two figures (DEC-1791). The steady figure: on one server of 2 vCPU and
4 GB, with the database on the same machine, up to 200 people working together on PostgreSQL and
50 on SQLite, at 100,000 records per large table, see every page's first content within 1 s,
ready within 3 s, each interaction within 300 ms and one request, and each records API call
within 0.5 s; `load-steady` judges it. The crowd figure: a crowd arriving in the same second (200
on PostgreSQL, 50 on SQLite) is served in order, everyone within N seconds, N set by the
`load-people` shape on the reference machine and written nowhere public until measured; saves
inside the crowd are judged by `load-saves`. Beyond either, a fast "busy" answer within a second,
never a hang.

## Decision

### D1 — The server computes (candidate)

The server computes every answer a reader sees, over all the data she may read, and sends the
window shown plus the true total; the browser keeps only what needs a browser (typing, dragging,
opening, focus, the feedback of her own action) and never derives an answer from rows it holds.
It extends ADR-067 D1. **Candidate**: the corrections already on their way make it true for
counts (`DL1.2`, `DL9.2`, `[now]`); the conversion of every view type to a window plus a total comes
after the read-only grid pilot.

### D2 — Closed content is not read

Content behind a closed tab panel, dialog body, sheet, drawer or collapsible is neither read,
drawn nor shipped until it is opened.

- **Addressed tab sets** (`$query`): the server draws the addressed panel open and plans no read
  for the others. Opening another panel asks for that panel alone, as a region, never the whole
  page (`DL3.6`, `[p0]`, items W0-8 and W0-9). `Data Plan Coverage` gains a deferral column per
  container type (tier-1 gate, with W0-8).
- **Literal tab sets whose panels read data, dialogs and sheets** are deferred through an engine
  panel route (an engine-internal address, never a page URL, never in the page cache),
  prefetched on hover or focus of their label. A literal tab set whose panels read nothing keeps
  shipping them inline.
- **Static builds and print** render every panel; a link to an element inside a closed panel
  opens that panel.
- A write that concerns an element in a closed panel does nothing while it is closed; opening it
  reads fresh.

Consequence for ADR-067: closed content is absent from the first-paint plan (A1 below).

### D3 — Refuse and recover

Under load the instance refuses the excess fast and recovers; it never slows everyone. Every
part below is a condition of every later server-drawn conversion, because
"the server computes" sends every interaction to the server.

1. **Admission.** One bounded admission queue per instance with four classes, highest first:
   (1) a reader's own write and own interaction, (2) sign-in and page loads, (3) background
   refreshes after others' writes, (4) exports and automation runs. Every route and page funnel
   belongs to one class, held by the `Admission Class Census` unit test (`SC2.1`). Past the
   queue, a `503` with `Retry-After` within 1 s; a refused page load gets a plain "busy" page that
   retries by itself (`SC2.2`). Automation runs are delayed (they stay `queued`, durably), never
   refused; **a write is never refused to let a read through** (`SC2.3`). The queue's size is an
   engine default with an operator env var, identical self-hosted and on Cloud (ADR-020 D1).
   Answers carry `Server-Timing` phases (`queue`, `db`, `total`) when the operator turns them on.
   **As built**, the line is 64 wide, the database has no gate of its own and the early refusal
   is added: "As built: admission's final shape" below.
2. **Cancellation at both ends.** An island read carries its abort signal (`DL4.3`); a request
   whose reader left stops its server work: the statement is cancelled on PostgreSQL (`SC3.1`).
   `Effect.timeout` answers a request and does not stop its work, so the request's signal reaches
   the driver (`SC3.2`). **A write already started is never cancelled** (`SC3.3`): a reader who
   submits and closes the tab has still written. On SQLite a synchronous statement runs to its end: cancellation and the timeout drop a statement still queued, and ADR-074 holds what a running one keeps.
3. **Single-flight.** Identical reads in flight (same read, same write generations, same
   permission fingerprint) share one computation; nothing is kept after it settles, and a
   read-model run that may act is never shared (`SC4.1`).
   This is not caching: ADR-070's cache keeps answers, single-flight shares a computation still
   running, and the cache is never widened to obtain it (`SC4.2`; ADR-070 amendment below).
4. **Statement timeout.** The engine sets a default statement timeout equal to the request
   deadline; `DATABASE_STATEMENT_TIMEOUT_MS` overrides it; migrations and backups are exempt; a
   timeout is counted (`SC5.1`).
5. **No re-ask.** After a deadline the browser waits for the late answer, never asks again; it
   honours `Retry-After` with jitter and never retries sooner; an island keeps its last data with
   an "updating paused" mark and never shows an error for a background refresh (`DL4.8`).

### D4 — Read shapes

Lookups and rollups join base tables, one join per relationship, never a view nested in a view
(`SC6.1`, W1-1). Totals, groups and windows are computed on the base table first, where an index
can serve them; computed columns are materialised only for the rows of the window (`SC6.2`,
W1-2 with W1-4). Identical answers on both engines is the specification, asserted by parity
specs (`SC6.3`). The `SQL Read Shape` census (unit test over the compiled SQL, both dialects) ships
with W1-1 and W1-2 (tier 1).

### D5 — Write shapes

A batch is a few statements whatever its row count, all-or-nothing, with one announcement; a
write never reads each row back through the computed view (`SC6.4`, W1-3 and W1-3b). Every write,
the browser's included, goes through the announcing write path with its mutation id and receipt
(ADR-068 D1 to D4; `DL5.3`): calendar drag, timeline resize, paste, CSV import, gallery toggle and sheet writes included, held by `sovrium/island-write-through-runtime`. Automation bookkeeping is 2 to 3
statements a run and automation writes are announced as merged bursts (`DL6.4`, `[p1]`).

### D6 — Work that grows with a request (candidate)

Work that grows with a request (exports, large renders, serialisation) never runs unbounded on
the server's thread: exports stream, and move to the background past an engine threshold.
**Candidate**, to be settled with a measurement. Until then
one rule is in force for every surface: nothing table-sized runs on a request path (`DL3.8`).

### D7 — Stated width

Every page has a stated statement width, one engine constant, so one reader's page cannot hold
the pool; every parallel read states its width (`Effect.all` with `concurrency`), the streamed
draw and the render resolvers included (`SC2.4`, `DL3.4`, W0-7). The `Effect.all` width lint is
widened to `src/presentation/**` with W0-7 (tier 1). **As built (2026-12-09)**: W0-7 shipped as
`Page Read Width Census` instead (every member of the page reader `DataSourceDb` takes its place
in the request's one width, `READS_IN_TURN`), because the lint cannot see a width held at the
leaf; the lint stays on `infrastructure/database/**` and `application/**`. The width counts
calls, not statements (`performance-checklist.md`, DL3.4).

### D8 — Guard-rail order and homes (candidate)

The engine does the right thing silently; then `sovrium advise`'s performance budget warns; then
the skills teach. Never a schema key for loading, caching or pacing (ADR-069), never a refusal of
a valid config (ADR-039 for any later refusal); limits identical self-hosted and on Cloud; operator
tuning by env var; one server per app. The one boot refusal proposed, a transaction-mode pooler in
front of PostgreSQL, is the founder's decision. **Candidate**: the guard-rail waves are re-planned
at the decision point.

### D9 — Measurement

Every rule in `server-capacity.md` and every performance rule in `data-loading.md` has a
`perf:check` scenario or a stated "discipline only" in the checklist
(`docs/architecture/patterns/performance-checklist.md`). Counts are gated, shrink-only
(`scripts/baselines/perf-budgets.json`); clocks are reported against the promise, never gated,
because they depend on the machine (ADR-067 D10 and D11). The first shapes are
`load-wide-table`, `load-relations`, `load-views` and `load-writes` at 10,000 and 100,000 rows,
on both engines, and the concurrency scenarios S1 to S5 with one cancellation scenario. The
engine exposes what a scenario must read: statement counts and rows per answer (on `main`),
queue depth and refusals per class (with W0-1), statements still running after an abandon and
timeouts (with W0-2 and W0-4), and, before automations are changed, statement counts outside a
request with run, waiter and worker gauges. Timed reads are an explicit local
`bun run perf:check --timed --wait` in a quiet window or a `performance.yml` dispatch.

### D10 — The promise as acceptance (candidate)

The two figures above is the programme's acceptance criterion; its numbers live in one module read
by the harness, the manual and the skill, and it is published only once met on both engines.
**Candidate**: the module, its drift gate and the publication are the programme's close (Z2),
signed by the founder.

## As built: admission's final shape (2026-12-11)

**Status of this section: as built on `main`.** The rulings are DEC-1781 (A1, A2, A6, A7, B, C,
E, F), DEC-1782 and its Amendment A1 in `docs/user-stories/decisions.md`, which supersede
DEC-1778 C; their reasons and measurements are there and are not restated. Where D3.1 differs,
this section wins. The pattern is `docs/architecture/patterns/admission-and-cancellation.md`.

- **One line, 64 wide, on both engines** (`DEFAULT_MAX_ACTIVE_REQUESTS`,
  `src/domain/models/process-env/request-admission.ts`). `SOVRIUM_MAX_ACTIVE_REQUESTS` bounds the
  requests the server works on at once, whatever they wait on (the database, rendering, storage,
  an outside call); it is not a database size. `SOVRIUM_MAX_QUEUED_REQUESTS` stays 256. The line
  keeps D3.1's class order.
- **No database gate.** The database is bounded where it is used: on PostgreSQL **one request
  pool** (`DATABASE_POOL_MAX`), its statements sent by the driver in arrival order, saves among
  them; on SQLite the readers (`DATABASE_SQLITE_READERS`) beside the one writer. A page's
  statements stay within the page read width (D7).
- **The early refusal.** A page load or a body-less `GET`/`HEAD` is answered busy as soon as the
  line, at the rate it has given turns back while full, cannot reach it before its own wait runs
  out; judged on arrival and again as the rate moves, never before 8 turns were given back while
  full (`MIN_TURNS_FOR_RATE`, `src/infrastructure/server/request-admission-queue.ts`), never a
  write and never an automation call (`SC2.3`). Counted in `http_admission_refused_early_total`
  and in `http_admission_refused_total`.
- **A turn is taken once the body has arrived** (`src/infrastructure/server/request-body-arrival.ts`):
  a body of unknown length is read first too, within `API_BODY_LIMIT_BYTES`, and refused past it as
  before. **Stated limit**: a bucket upload writes its body to storage as it arrives, so it takes
  its turn on arrival and holds it while the body arrives, bounded by the idle guard and the body
  deadline.
- **Waits below the line are counted**: `db_pool_waiting` (the statements sent to the request
  pool beyond its connections: a floor, exact once every connection is busy;
  `src/infrastructure/database/sql/request-pool-count.ts`) and `db_sqlite_readers_waiting`.
- **A save waits its turn for a connection.** On PostgreSQL a save is a statement
  like any other. What bounds its wait: a read holds its connection at most to its request's
  deadline (or `DATABASE_STATEMENT_TIMEOUT_MS`), a read whose caller left is cancelled, a save is
  never refused early and keeps its place up to `API_TIMEOUT_MS`, and a started save is never
  stopped. **Reopened by one measurement** (DEC-1782 A1 point 5): the `load-saves` shape of
  `perf:check` (`specs/perf/load-saves.perf.ts`: the `load-people` burst of 200 on PostgreSQL at
  the default budget with 50 signed-in saves inside it), alternated against `main`, two runs. It
  reopens if a save is not stored, is answered anything but its success, or if the saves' p95 from
  sent to stored exceeds the same run's first-content p95.

**Rejected, by measurement: do not rebuild these.** Each was built, held correct by its criteria,
and measured worse for readers on the `load-people` burst.

| Design                                                                                       | Decision                 | Why it was refused                                                                                                                          |
| -------------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| A line sized to the database's places (8 turns on PostgreSQL)                                | DEC-1778 C, by DEC-1781  | It moved the wait from the pool into the line and turned it into slow refusals: 84 of 200 people got the busy page, each after about 9.8 s  |
| A class-ordered gate in front of the database (a free connection given to the highest class) | DEC-1781 A3, by DEC-1782 | It bought a fast sort with 35 to 40 busy pages in 200; even in arrival order the gate roughly doubled first content                         |
| A save reserve: a quarter of the request connections kept for writes, in a second pool       | DEC-1782 A2, by its A1   | On a read-bound server reads kept 6 of 8 connections: database time per request doubled to quadrupled and first content slowed for everyone |

## Gates

Tier 1 ships with its item, each with its paragraph in `docs/architecture/quality-gates.md`:
`sovrium/island-write-through-runtime` (C6), `Admission Class Census` (W0-1), the signal and
timeout unit contracts (W0-2, W0-4), the `SQL Read Shape` census (W1-1, W1-2), the `Effect.all`
width widened to `src/presentation/**` (W0-7, built as `Page Read Width Census`, D7), the `Data Plan Coverage` deferral column (W0-8),
PostgreSQL counts in the release preflight and `Performance Promise Drift` (Z2).
Tier 2 is a checklist row with a promotion trigger (`performance-checklist.md`). This record
writes no gate.

## Alternatives refused

- **A cache in place of admission and single-flight.** Keeping answers does not stop a burst of
  misses after a write, and widening the cache needs its own security review (ADR-070). Refusal,
  cancellation and single-flight are needed whatever the cache keeps.
- **Per-page knobs for width, deadline or deferral.** A config key for pacing is the shape
  ADR-069 refuses; the engine knows the page better than its author.
- **Clocks as gates.** They depend on the machine; counts are deterministic.
- **A cap on rows instead of a window.** A cap hides rows silently; a window with the true total
  never does. The request bounds that exist (`MAX_PAGE_SIZE`, a batch of 1,000) are request
  bounds, not answer caps, and stay.

## Consequences

- **Positive.** A busy instance answers "busy" in under a second instead of hanging; an abandoned
  read stops costing; a large page reads what is open; computed reads join base tables.
- **Negative.** A reader past the instance's range sees a refusal where she saw a slow page; a
  deferred panel can show a loading state for its first open; on SQLite the cancellation drops queued statements only (ADR-074).
- **Behaviour an author could notice** (announced in the changelog, ADR-039 where breaking):
  automations of one event may overlap and delivery becomes at-least-once (both after the
  decision point, ADR-065 amendment); three deprecations (`pollIntervalMs`, the calendar's
  `maxEventsPerDay`, the unpaged run history). _Dated note, 2026-12-29: `maxEventsPerDay` warned in
  0.51.0 and 0.52.0 and is refused from 0.53.0 ([ADR-039](./039-config-stability-on-0x.md) D1d)._

## Review

**Review date**: 2027-06-08.
