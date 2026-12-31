# Data loading: the engine owns how and when

> Generated from [`.claude/rules/data-loading.md`](../../../.claude/rules/data-loading.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** when you touch `src/presentation/**`, `src/application/use-cases/**`, `src/application/ports/services/**`, `src/domain/models/app/pages/**`, `src/domain/models/app/read-models/**`, `src/domain/models/api/**`, `src/infrastructure/realtime/**`, `src/infrastructure/server/cache/**`, `src/infrastructure/database/**`, `specs/pages/data-loading/**`, `specs/perf/**`, `specs/records-api/**`, `specs/fixtures/sql-write-notice.ts`, `docs/user-stories/**`.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.
>
> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.

Binding lines of ADR-067 to ADR-071 and ADR-073; admission, cancellation and SQL shapes are in
`server-capacity.md`. Rationale: `docs/architecture/data-loading.md`, same numbers.

Tags: **[now]** true on `main`; **[p0]**, **[p1]** (performance), **[w1]**…**[w3]** (data-loading waves):
until it lands, build no new instance of the old way. A path without `src/` is planned. Ids:
`docs/architecture/patterns/performance-checklist.md`.

## 1. The principle [now]

The config says **what** a page shows; **how and when** its data is read, refreshed, cached,
prefetched and navigated is the engine's alone. A slow or stale page is fixed in the engine,
measured with `bun run perf:check`, never with a new option.

- **DL1.2** [now] The server computes every count, total, group, order and search result over
  all rows the reader may read; the browser never derives one from rows it holds.

## 2. What never enters the schema [now]

- No loading, refresh, cache, prefetch, poll, batch, lazy, stale-time, revalidate, run-on-load,
  delay or navigation-mode key, on any component, data source, action or page; no freshness knob
  (`maxAge`) on a read model **[w3]**.
- `dataSource.refreshMode`, `onSuccess.refetch`, `clientSideNavigation`, `trackNavigation`,
  `tables[].comments.refreshMode`: refused. Removing another: three ordered steps (long form §2).
- Kept: `reload: true` (**[w1b]** an in-place refresh), `pollIntervalMs` on a `system` source.

## 3. Adding a read or a data binding kind

- **[w2a]** A compiler case in `domain/models/app/pages/data-plan/` plus its `DATA_PLAN_COVERAGE`
  entry (`Data Plan Coverage` fails otherwise); a server-drawn component gets a region id.
- **[now]** Read through the read use-cases, as the caller, through the one evaluator (ADR-054).
  **Never a loopback request** from a render path (`sovrium/no-loopback-read-in-render`).
- **[now]** State the width of any parallel read; give each read a timeout and an
  `Effect.fn('<slug>.<verb>')` span. **DL3.4** [now] the streamed draw and render resolvers too
  (SC2.4), a place per call, [p0] not per statement. Timing header: `Server-Timing` only.
- **[w1]** A read the browser needs after load goes through `POST /api/reads`.
- **[now]** Pin its cost with a query-count assertion (`X-Sovrium-Db-Queries`).
- **[now]** A page is drawn whole and sent in parts: no `renderToReadableStream`, `<template>`,
  placement script or new inline script; a read deciding the status or a header is head-phase.
- **DL3.6** [now] A closed panel of an addressed tab set is neither read nor drawn at first
  paint; opening it asks for that panel alone.
- **DL3.7** [p1] The app's own `system` reads call the read use-cases, never an in-process `hono.fetch`.
- **DL3.8** [now] Search and pickers ask the server over the whole table; nothing table-sized
  runs on a request path.

## 3a. The read-set cache, as built and on [now]

- `READ_SET_CACHE_ENABLED` stays a constant, never an env var or config key. Kept: figures, and
  a signed-in reader's records reads (her page, her one session cookie); never a key's, token's or
  visitor's records, a read-model or system-source answer.
- **DL3a.1** Keep, share or hand over only what `mayKeep` and `readsAsWritten` admit; a kept
  answer's fingerprint names the account whenever the answer may name its reader.
- **DL3a.2** A page's late read is handed over once to its island, never recomputed. Single-flight
  (SC4) and a hand-over keep nothing: never widen this cache for them.
- **DL3a.3** A spec needing a live read sends an unmet `X-Sovrium-Min-Generation` (`liveReadHeaders`).
- The read set is the config closure (`readSetClosureOf`), never narrowed. A new field type or
  table option stays unkeepable until in `FOLLOWED_FIELD_TYPES` / `FOLLOWED_TABLE_OPTIONS`, with
  why a generation follows it. Narrowing a never-kept case is a recorded decision.
- No PostgreSQL client beside the gated pool (`own-write-admission.ts`); nothing unsigned grants trust.
- A criterion about cost states two costs: _read_ and _asked again_.

## 4. Adding or changing an island

- **[w2a]** Start from the seeded answer; never fetch at mount for data the server drew.
- **[w1b]** Read through `islands/runtime/planned-query.ts` only, with `meta: { reads, class }`.
  **[now]** No new raw `useQuery`, no new `useEffect` + `fetch` for data.
- **[w1b]** Never write the cache by hand outside `islands/runtime/`.
- **[now]** Interaction reads keep the previous data on screen. Island code is lazy by default.
- **DL4.3** [now] Every read passes its abort signal (`sovrium/island-read-forwards-signal`).
- **DL4.8** [now] Honour `Retry-After` (jittered), never retry sooner nor re-ask after a deadline;
  keep the last data, marked "updating paused".

## 5. Adding a write

- **[now]** Commit through the write primitive that announces to `RecordChangeFeed`
  (`Change Feed Write Coverage`).
- **[now]** Accept the mutation id and return the write receipt (`X-Sovrium-Wrote`);
  `Write Receipt Coverage` fails an API write that does not declare both.
- **DL5.3** [now] Every browser write goes through
  `beginWrite` to `applyWrite(...)` (`sovrium/island-write-through-runtime`); no hand optimistic
  update, no new event-bus write event.
- **DL5.5** [now] Refresh: the writer's tab from the receipt (0 requests); others patch within
  250 ms; a re-read figure within 1 s, spread, once per element per burst; reconnect jittered.
- **[now]** No new `location.reload()` or document load after a write. **[w1b]** Undo on delete
  only where restore exists, never on a GDPR erasure.
- **[now]** A writer in another process writes through the same primitive and the
  `WriteGenerations` port, never a raw statement, never the notice before the commit, never a call
  to the running server; it ships with a spec on both engines.

## 6. Adding an automation action

- **[now]** A write action announces through the same primitive; **[w1b]** it propagates the run's
  mutation id. **[w3]** Classify it for the read-only bridge.
- **DL6.2** [now] A cron fires once per tick on any number of servers; a run finalises in one
  transaction; one definition row per automation. **DL6.4** [now] Bookkeeping 4 statements a
  run, one definition lookup; a batch's records overlap, each in write order; merged bursts.

## 7. Adding a read model [w3]

- Prefer the declarative `query` kind; `code` only for what it cannot express, on the read-only
  bridge, with `reads:` as a check and no `maxAge`. Always as the caller (ADR-054), 404 ladder
  before any param check. `dataSource.system` stays; add no new one to the templates.

## 8. Navigation

- **[w1]** In-page navigation is engine behaviour on every page (never the console); never key it
  on a sidebar. **[now]** The one opt-out is `data-no-spa`.
- **[w1]** A server-only shell part lives in an addressed region the partial carries.
- **[w1b]** The visited-page cache is memory only: never `localStorage` or IndexedDB.

## 9. Specs and user stories

- **[now]** A data story names the elements a write concerns and their refresh target, and states
  **0 document loads** after the write.
- **DL9.2** [now] A count, total or group a reader sees is asserted against the database, never
  against what was loaded; a criterion names a window, never a cap.
- **[now]** Budgets are counts; clocks are `perf:check --timed`, never a unit assertion. Cache and
  read-model specs run on both engines.
- **[now]** `executeQuery` announces its writes on PostgreSQL; a spec with its own `pg` client
  sends the notice itself. Never work around a stale read with a wait or a reload.
- **[now]** A spec counting statements retries "write, read, read again" until the repeat costs
  less, then asserts exactly.
- **[now]** Write-refresh specs live under `specs/pages/data-loading/`; no snapshot assertion.

## 10. Commands

```bash
bun run perf:check --counts --shape <name> --wait # lane: its shape
bun run perf:check --counts --wait # at the end: every shape
bun run typecheck:effect
```

- `perf:check` takes `--wait`, is never in `quality`. Session, identity or
  records read path: `raw-read` on both dialects;
  the page connection: `portal-islands`.
- **An implementer lane never edits `scripts/baselines/perf-budgets.json`**: it reports the
  overrun; a raise is the toolchain owner's, with a `mustReturn` entry.

## 11. Who decides what

Product shape: `product-specs-architect`. Plan, cache, write contract, gates, harness, this rule:
`repo-toolchain-architect`. Code: `spec-implementer`. Audits: `codebase-refactor-auditor`.
Record signatures, ADR-039 exception: maintainer.
