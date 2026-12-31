# Data loading: the engine owns how and when (detail)

The full text of the data-loading rule. Its binding core, the part that loads when you work on a
read, an island, a write or navigation, is `.claude/rules/data-loading.md`, with the same section
numbers as this document; the core was split out on 2026-12-04 so the rule fits the harness's
per-file budget (`docs/architecture/patterns/harness-context.md` §3). When the two disagree, the
core is stale: fix it from here.

Records:
[ADR-067](../../docs/architecture/decisions/067-engine-owns-data-loading-page-data-plan.md) (the
read side: the page data plan) and
[ADR-068](../../docs/architecture/decisions/068-write-refresh-contract-and-engine-navigation.md)
(the write side and navigation), and
[ADR-070](../../docs/architecture/decisions/070-read-set-cache-and-identity-stamp.md) (the
read-set cache and the identity stamp, Proposed), and
[ADR-071](../../docs/architecture/decisions/071-declarative-read-models.md) (declarative read
models, and what becomes of `dataSource.system`, Proposed). Patterns:
`docs/architecture/patterns/page-data-plan.md`,
`docs/architecture/patterns/write-refresh-contract.md`,
`docs/architecture/patterns/engine-navigation.md`,
`docs/architecture/patterns/read-set-caching.md`,
`docs/architecture/patterns/declarative-read-models.md`.

**Some rules are written ahead of the code.** Every rule below carries a tag:

| Tag                                                 | Means                                                                                                                               |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **[now]**                                           | True on `main` today; follow it now                                                                                                 |
| **[w1]**, **[w1b]**, **[w2a]**, **[w2b]**, **[w3]** | A target. Until it is built, do not build a new instance of the old way; when your change touches the area, build toward the target |

A path written without its `src/` prefix (`application/use-cases/pages/`) is planned and does
not exist yet.

## 1. The principle [now]

The config says **what** a page shows. **How and when** its data is read, refreshed, cached,
prefetched and navigated is the engine's decision alone. A config author never tunes loading,
and neither does a spec, a template or a skill. When a page is slow or stale, the fix is in the
engine, measured with `bun run perf:check`, never a new option.

## 2. What never enters the schema [now]

- No loading, refresh, cache, prefetch, poll, batch, lazy, stale-time, revalidate, run-on-load,
  delay or navigation-mode key, on any component, data source, action or page.
- Not the four keys the engine owns: `dataSource.refreshMode`, `onSuccess.refetch`, the sidebar's
  `clientSideNavigation` and `trackNavigation`. A config carrying one is refused, with a message
  naming the replacement. `tables[].comments.refreshMode` is refused too, as an unknown key
  (ADR-039 D2r).
- **Removing another such key takes three steps, in this order** (DEC-1674, Amendment A1), each
  leaving a branch whose own configs validate and behave:
  1. **The engine does the key's job without the key**, as additive changes that refuse nothing.
  2. **The templates, the library blocks and the console drop the key.** The template sources
     under `scripts/build/template-sources/` are what is edited; `bun run build:templates`
     follows. Every page keeps showing what it showed.
  3. **The key is refused**, with the upgrade note in the removing commit.

  A lane never takes a later step before the earlier one is on its base: refusing first would
  stop the pages that still depend on a key from reading again.

- Not `maxAge` or any freshness knob on a read model **[w3]**: how fresh an answer is, is the
  engine's. No read-model answer is kept at all (§3a).
- Kept, and not loading design: `reload: true` (it means "show fresh data"; from **[w1b]** it is
  an in-place refresh, not a document load), `pollIntervalMs` on a system source.
- **Guard**: `Infrastructure Key Census`, an enforcing drift gate, refuses infrastructure-shaped
  option names unless allow-listed (ADR-069).

## 3. Adding a read or a data binding kind

- **[w2a]** Add a compiler case in `domain/models/app/pages/data-plan/` (a pure function, total
  over every binding kind), and its entry in `DATA_PLAN_COVERAGE` (`data-plan/coverage.ts`: the
  case function, or `'not-planned: <reason>'`). `Data Plan Coverage` reads the schema's binding
  kinds and data-bearing component types and fails on any it lacks, on a planned type the
  compiler plans no read for or the page's read bound counts 0 for (a case lands WITH its unit in
  `read-bound-service.ts`), and on a `not-planned` reason that names no home: an open item, or a decided behaviour (read at mount, read on open, read by the server while
  the page is drawn). A component that draws server-side also gets a stable region id and its tables in
  the region read-set map.
- **[now]** Read through the read use-cases, which apply the one authorisation evaluator
  (ADR-054), as the caller. **Never a loopback request**: no caller of `AppSelfDispatch` from a
  render path, and no loopback reader back in it. The render path's own-API reads go in process
  through `src/presentation/api/runtime/page-endpoint-readers.ts`, as the session the page
  resolved (a page drawn without one reads as a visitor); the loopback reader left with **[w2a]**,
  and `sovrium/no-loopback-read-in-render` refuses a new one: enforcing, and `Data Plan Coverage`
  fails on any suppression of it.
- **[now]** State the width of any parallel read (`Effect.all` with `concurrency`;
  `docs/architecture/patterns/bounded-database-fan-out.md`). Give each read a timeout and an
  `Effect.fn('<slug>.<verb>')` span: the span name is what `Server-Timing` shows. **[now]** The
  header is written on signed-in page answers only (phases for members, detail for
  administrators or with `SOVRIUM_SERVER_TIMING=detail`, nothing for a visitor, `off` removes
  it), by `src/infrastructure/server/middleware/server-timing-header.ts` from
  `src/infrastructure/telemetry/server-timing-tracer.ts`; never add a timing header elsewhere.
- **[w1]** A read the browser may need after load is reachable through the batch endpoint
  `POST /api/reads` (contract under `domain/models/api/tables/`, never a new `api/reads/`
  directory: it fails the layout gate).
  **[now]** After load, the reads of every answer the page's block left out go in one batch, kept
  open while an island still owes one, at most 1 s from the first ask; a write flushes it at once
  (ADR-067 A2, DEC-1863 point 5, `src/presentation/islands/runtime/batched-read.ts`).
- **[now]** Pin its cost with a query-count assertion through the `X-Sovrium-Db-Queries` seam
  (`specs/records-api/query-cost.spec.ts` is the model).
- **[now]** **A page is drawn whole and sent in parts** (the streaming render, ADR-067 D4 and D5
  as built; `src/application/use-cases/pages/draw-page-parts-with-plan.ts`,
  `src/presentation/api/pages/page-parts.ts`, `page-parts-answer.ts`). The render still produces
  strings; the page's document is CUT at marks, in document order, and each part is plain HTML
  the browser draws where it arrives. There is no `renderToReadableStream`, no `<template>`, no
  placement script and no new inline script: do not add one. Only a **signed-in reader's whole
  document** may be sent in parts, and only when it is not ready within 50 ms of its frame
  (`FIRST_PART_WAIT`); a page ready by then, a visitor's page, a content-only partial, a static
  build's page and the console's are sent whole. A **late section** is a top-level component of
  the main region whose rows the server draws from a system source, outside the header, the
  footer and the leading banners, and reading nothing that decides the status
  (`src/presentation/render/page/page-sections.ts`); a page that declares its own main region
  has none. Everything that decides the status or a header belongs to the head phase, which ends
  before the first byte: never put such a read in a section. A section not drawn in 9 s is sent
  as its own failure with a Retry.
- **[now]** What may be kept, and what never is, is §3a. Do not add a way around it.

## 3a. The read-set cache, as built and on [now]

Pattern: `docs/architecture/patterns/read-set-caching.md`. Code: the one program that consults
the store, `src/application/use-cases/tables/kept-answer.ts`; the port
`src/application/ports/services/read-set-cache.ts`; the store and the other-process listeners
under `src/infrastructure/server/cache/`.

- **On.** `READ_SET_CACHE_ENABLED` (`read-set-cache-live.ts`) is `true`, in the release that
  introduces the cache (ADR-070 D10, DEC-1676 Amendment A5), after four security reviews, every
  finding fixed before the switch. There is no
  environment variable and no config key for it, and none is added (DEC-1671 point 3). The
  constant stays so that keeping answers can be withdrawn in one line; do not turn it into a
  setting.
- **Where a store exists**: in a server's own boot only. A CLI verb, a static build and a unit
  test hold the store that keeps nothing, and so does a server that reads from replicas
  (`DATABASE_READ_REPLICA_URLS` on PostgreSQL; DEC-1676 A4 point 25).
- **What is kept**: a table's figures (`GET /api/tables/:table/aggregate`, alone or inside
  `POST /api/reads`), and the records reads a signed-in reader's page makes for itself (a list, a
  record, a view's records, and the rows its drawing reads). Nothing else. The records API's own
  callers and a visitor's page read their records live. **No read-model answer and no
  system-source answer is kept** (DEC-1671 points 1 and 2).
- **The read set is computed from the config, not observed.** It is the tables the read names plus
  their schema closure (`readSetClosureOf`, `src/domain/models/app/tables/answer-read-set-service.ts`):
  every table a definition already in the set names anywhere (a field, a row rule, a view), or
  whose relationship a lookup, rollup or count reads backwards, followed transitively. It is
  wider than what one read uses and never narrower (DEC-1679 A2 point 3). There is no recorder
  at the repository; do not add one, and do not narrow the closure to "what this read touched".
- **Never kept**, decided from the config and the read as asked (`mayKeep`): a read whose closure
  holds a table served from an outside database, a view computed by SQL or refreshed on a
  schedule, **a table showing a person** (a `user`, `created-by`, `updated-by` or `deleted-by` field: the user
  directory is written by the sign-in library, off the tables' write road), **a table whose
  records can be shared** (`permissions.share`: who reads a row then depends on the shares), **a
  table a relationship with `readState` points at** (each reader's unread count moves with her
  own reading), a table with a field type or a table option the closure does not follow (files
  and comments among them), or a table whose row
  rule, view, business rule or read-time value **reads the clock**; and any read that names a
  relative date or carries a calendar day or an instant (a page resolves `$today` and `$now`
  before it asks, so such a read cannot be told from a read of the clock). A table the app does
  not declare refuses. Narrowing any of these is a decision of its own (DEC-1671 Amendment A1
  point 14), never a lane's call.
- **A new field type or table option is unkeepable until it is followed.** The closure holds
  allow-lists (`FOLLOWED_FIELD_TYPES`, `FOLLOWED_TABLE_OPTIONS`): adding a type or an option
  without adding it there makes every table using it read live, which is the safe direction. Add
  it to the list only with the reason a write generation follows every value it can carry.
- **The order is the safety**: catch up with other processes' writes first (`ForeignWrites`; if
  the process cannot tell, the read is live and nothing is kept), take the generations of the
  read set BEFORE the read's first statement, keep the answer under those. Nothing is flushed:
  a write, a lost grant or a config reload makes the next key differ.
- **Several servers on one PostgreSQL database keep nothing.** Every server says it is there on
  the channel `sovrium_writes_servers` of its database every 250 ms, each word carrying its id and
  a value drawn for that word alone, and hears the others (`server-presence.ts`); while another
  was heard within the last 750 ms it serves and stores nothing, and every table moves each time
  one is heard. A server therefore keeps nothing for about a second after it starts. The word is
  unsigned because it can only withdraw trust: never let anything unsigned grant trust or name a
  table as unchanged (DEC-1676 A4 points 23, 24, 27).
- **A server writes only while the others hear it.** On PostgreSQL every statement of a server
  process leaves through one gated client (`src/infrastructure/database/sql/own-write-admission.ts`,
  with its connection room `own-write-room.ts`), whatever issued it. A write of an app table is
  sent, or committed, only while the server's own last word, known to have gone out, began within
  500 ms, and a newcomer takes none before the running servers have heard it. While any write
  transaction is open the server keeps one connection for its words; a server left a single
  request connection refuses a write still open about half a second after it began (DEC-1676 A6).
  A write waits up to the request deadline and is refused with `503` only after ten seconds of
  failed words. Never open a PostgreSQL client in a server process beside the gated pool: the
  census in `own-write-admission.test.ts` lists the reviewed ones.
- **One operating rule, for the upgrade onto 0.48 only**: a release before it says nothing, so on
  PostgreSQL the older server is stopped before the newer one starts on the same database, and
  the same when rolling back (DEC-1676 A5). It is documentation, in the upgrade guide; no gate
  can hold it. Do not describe a rolling deployment as safe for that upgrade.
- **An update that changes only a record's links is a write of its table** (DEC-1684): it moves
  the generation and is announced like any update.
- **A criterion about cost states two costs** (DEC-1670 Amendment 7): _read_ (the request right
  after a write to its tables) and _asked again_ (the same request, nothing written in between,
  served from memory). Two requests of one page are no longer expected to cost the same.
- **A spec's own SQL** announces itself on PostgreSQL: §9.

## 4. Adding or changing an island

- **[w2a]** Start from the seeded answer: the page-level data payload fills the shared query
  client on mount. An island does not fetch at mount for data the server drew. **[w1]** already
  for the KPI and the view-bound list.
- **[w1b]** Read through `presentation/islands/runtime/planned-query.ts` only, declaring
  `meta: { reads, class }`: `reads` lists every table the answer depends on (lookups and rollups
  included); `class` is `rows` (grid, list, kanban, gallery, calendar, picker) or `derived` (KPI,
  aggregate, chart, read model, system source, badge). **[now]** No new raw `useQuery`, no new
  `useEffect` + `fetch` for data (`docs/architecture/patterns/islands-data-fetching.md`).
- **[w1b]** Never write the cache by hand: no `setQueryData`, `setQueriesData` or
  `invalidateQueries` outside `islands/runtime/` (`apply-write.ts`, `seed-page-data.ts`).
- **[now]** Interaction reads (filter, sort, page, search) keep the previous data on screen
  while the next answer loads.
- **[now]** Lazy by default: an island's code, and any new runtime code that is not the click
  interceptor or the seed reader, is a lazy chunk (CLAUDE.md R2). The eager closure has almost no
  headroom; `Island Payload Budget` reads it. Island files stay within their line ceilings.

## 5. Adding a write

A write is any route, action, automation trigger, form submit, import or upload that changes a
record.

- **[now]** Commit through the write primitive that announces to the change feed
  (`RecordChangeFeed`). A write that bypasses it leaves every cache and every other tab stale.
  `Change Feed Write Coverage` fails it **[now]** (enforcing). It is the read-set cache's precondition, and the cache is on (§3a, ADR-070
  D10): a write that bypasses the feed now serves readers a stale answer for up to five minutes.
- **[now]** Accept the mutation id and return the write receipt (`X-Sovrium-Wrote`, filtered by
  table and by row: ADR-068 D2). A read model or system source answers `X-Sovrium-Read-Set`.
  `Write Receipt Coverage` fails any write operation of the API reference that does not declare
  both (enforcing since 2026-11-26).
- **[w1b]** In the browser, every write path ends in `applyWrite(...)`
  (`presentation/islands/runtime/apply-write.ts`). Never a hand-written optimistic update, never
  a new event-bus write event (`sovrium:crud-success` becomes an alias).
- **[now]** No new `location.reload()` or document load after a write. **[w1b]** Existing ones
  are drained; `reload: true` becomes an in-place refresh.
- **[w1b]** Undo on delete only where restore exists, and never on a GDPR erasure (S5).
- **[now]** **A new writer in another process** (a CLI verb, a one-shot unit, anything but the
  server that writes the app's tables): write through the same primitive and the
  `WriteGenerations` port as the server does, never a raw statement. On PostgreSQL the port's Live
  in such a process sends the signed notice on `sovrium_writes` after each commit, as the first
  statement after it (the bump runs before every other effect the commit releases: DEC-1676 A3
  point 16), and, from a finalizer, one notice naming every table the command wrote; that is how a
  running server learns of it within a second (DEC-1676 point 5, ADR-070 D11). Never send the notice before the commit,
  never draw a generation inside the writing transaction, never call the running server instead.
  On SQLite there is nothing to add: the server sees any other connection's commit through
  `PRAGMA data_version`. True: the notifier, the bump first after a commit and the
  server's listener (installed at a server's own boot, ADR-070 D11 build order steps 3 to 5) are
  built. Add a spec that runs the verb beside a running server and reads the read set's generation
  of the table it wrote, on both engines (`API-TABLES-WRITE-RECEIPT-019`'s shape). **[w2a]** Once
  the cache lands, the same spec also carries the `X-Sovrium-Db-Queries` positive control (a hit
  before, a miss after; `API-TABLES-WRITE-RECEIPT-021`). A writer that cannot go through the port
  is a defect `Change Feed Write Coverage` fails, not a case for the five-minute ceiling.

## 6. Adding an automation action

- **[now]** A write action announces through the same primitive as a route, and **[w1b]**
  propagates the run's mutation id into its change events.
- **[w3]** Classify it for the read-only bridge a code read model runs on: a read action is
  allowed there, a write, `http` or AI action is refused.

## 7. Adding a read model **[w3]**

Design stage: ADR-071 and `docs/architecture/patterns/declarative-read-models.md`.

- Prefer the declarative `query` kind (base table, `where`, `include` over links, `groupBy`,
  metrics; filter and aggregate vocabulary plus the formula language, never SQL, so every output
  traces to a granted source). It compiles through the records read plan and answers in at most
  3 statements beyond identity, the same on SQLite and PostgreSQL.
- The `code` kind only for what the vocabulary cannot express. It runs on the read-only bridge
  (an allowlist of record reads as the reader), declares `reads: [tables]` as a CHECK against
  what it actually read, never a grant; it has no `maxAge`; it runs one worker per run
  (ADR-050) unless that record is amended on a measured p95 start-up above 50 ms.
- Always as the caller, through the one evaluator (ADR-054). The 404 ladder runs before any
  param check: unknown name, unreadable base (or none of `reads`), a grouping or a param-bound
  condition on an unreadable field. Everything else unreadable is absent from the answer.
- Params are typed and bound as values; `limit`, `offset` and `sort` are reserved. The answer
  carries `X-Sovrium-Read-Set`, and `POST /api/reads` batches it as its fifth read.
- `dataSource.system` stays and is not deprecated (DEC-1680); an automation used as a read model
  keeps working and `sovrium validate` hints at a `readModels` entry. Do not add new ones to the
  repository's templates.

## 8. Navigation

- **[w1]** In-page navigation is engine behaviour on every page, sidebar or not, static builds
  included, never on the operator console. Do not key navigation behaviour on the presence of a
  sidebar or any other component.
- **[now]** The one author-level opt-out is the per-link `data-no-spa` attribute. A destination
  declaring `scripts` or `presence` loads in full.
- **[w1]** A server-only shell part (a sidebar entry gated by visibility, the current mark, the
  title) lives in an addressed region the partial carries; never only in the full document.
- **[w1b]** The visited-page cache lives in memory only; never put page data in `localStorage`
  or IndexedDB.

## 9. Specs and user stories

- **[now]** A data story names the elements a write concerns and their refresh target from the
  concerned-element table (`docs/architecture/patterns/write-refresh-contract.md`), and states
  **0 document loads** after the write (except a language change).
- **[now]** Budgets are criteria, written as counts where they can be: requests after load, SQL
  statements, document loads. A clock target is stated, but measured by `perf:check --timed`, not
  asserted with a wall-clock bound in a unit test.
- **[now]** Cache and read-model specs run on SQLite and PostgreSQL.
- **[now]** **`executeQuery` announces its writes on PostgreSQL.** A call that may have written
  sends the signed `all` notice on `sovrium_writes` after its commit, as `sovrium seed` does, and
  returns once a second connection of the fixture has received it
  (`specs/fixtures/sql-write-notice.ts`); a call that provably only reads sends nothing, a
  database with no signing key yet (no server has listened on it) sends nothing, and SQLite
  never reaches that code. So a spec may read a page and THEN seed by SQL. A spec whose subject
  is a write nobody announced passes `executeQuery(sql, params, { announce: false })`. A spec that
  opens its own `pg` client, or whose `SELECT` calls a function that writes, is not covered: it
  writes through `executeQuery`, or sends the notice itself. Never work around a stale read in a
  spec with a wait or a reload.
- **[now]** **The files that hold a database client of their own** (not covered by the notice).
  Derived on 2026-11-28 with
  `rg -l "from 'pg'|import\('pg'\)|new Pool\(|new Client\(|new SQL\(" specs`, the harness's
  own files (`specs/fixtures.ts`, `specs/fixtures/database.ts`, `specs/ci/setup-shared-containers.ts`)
  and the two doubles whose `Client` is an FTP or SFTP one left out; re-run it rather than trust
  this list:
  - specs: `specs/automations/actions/app.spec.ts`, `specs/cli/commands/backup-restore.spec.ts`,
    `specs/cli/commands/dev.spec.ts`, `specs/cli/seeding-data.spec.ts`,
    `specs/cli/seeding-data/record-authors.spec.ts`,
    `specs/cli/seeding-data/scoped-and-repeated-runs.spec.ts`,
    `specs/infrastructure/default-database-provider/one-postgresql-connection-budget-per-instance.spec.ts`,
    `specs/infrastructure/scaling.spec.ts`, `specs/tables/field-types/advanced/count.spec.ts`,
    `specs/tables/field-types/advanced/rollup.spec.ts`,
    `specs/tables/table-advanced/database-functions.spec.ts`,
    `specs/tables/table-advanced/database-triggers.spec.ts`,
    `specs/templates/order-management/integrations-the-api-and-git.spec.ts`;
  - helpers: `specs/cli/import/_supabase-project.ts`, `specs/fixtures/retool-database.ts`,
    `specs/helpers/released-baseline.ts`, `specs/templates/backend/wrenfield.ts`.

  The list is a census of who holds a client, not of who owes a notice: it was not read file by
  file. A file that writes an app table of a running server and then reads through that server
  owes the notice; one that writes an outside source, or a database built before the boot, does
  not.

- **[now]** **A spec that counts statements waits for the store, then asserts exactly.** A server
  keeps nothing for about a second after it starts on PostgreSQL and whenever it is not sure it
  has heard every write. Retry the round "write, read, read again", write included, until the
  repeat costs less; only that positive control is waited for (DEC-1671 Amendment A1 point 17).
- **[now]** **Servers and databases in the harness.** Every test gets a database of its own
  (`generateTestDatabaseName` is unique per call), so two tests never share one and their
  servers never hear each other. Within one test, a replacement server boots before the outgoing
  one stops, unless the boot passes `stopPreviousFirst`: on the same database the two hear each
  other for the overlap, and the replacement keeps nothing until the trust window after the
  outgoing one stopped. A second server on demand, on the database the first runs on, is the
  `startPeerServer` fixture (`docs/architecture/testing-strategy/18-fixture-quick-reference.md`);
  PostgreSQL only.
- **[now]** Write-refresh specs live under `specs/pages/data-loading/` (no new top-level
  `specs/` directory, which would need a new `domain:` label). No snapshot assertion in them.
- **[now]** Never propose a loading, refresh or navigation key to make a criterion pass (§2).

## 10. Commands

```bash
bun run perf:check --counts --shape <name> --wait  # lane: counts mode on the shape you touched
bun run perf:check --counts --wait                 # router, wave close: counts gate, every shape
bun run perf:check --timed --dialects sqlite,postgres --wait   # timed, reported, never gated
bun run perf:budgets                               # the verdict over the last report; --update-baseline lowers, never raises
bun run perf:budgets --require-returned           # wave close: fails while a hand-raised ceiling is above its target
bun test:e2e -- <spec file> --grep <ID>           # one file; a directory is refused (exit 2): use test:e2e:domain
bun run scripts/drift/check-change-feed-write-coverage.ts      # enforcing; --report-only reads without failing
bun run typecheck:effect                          # any change to the runner, the cache or a read use-case
bun run scripts/drift/check-layout.ts --explain <path>         # where a new file goes
```

**[now]** A plain records read's identity cost is held by the `raw-read` shape
(`sql-statements-record-read`, `sql-statements-list-read`, both engines), frozen at today's 6 and
7 statements and lowered to ADR-070 D8's bound (2 and 3) when the identity stamp lands; a lane
touching the session read, the caller's identity or the records read path runs
`bun run perf:check --counts --shape raw-read --dialects sqlite,postgres --wait`.

**[now]** The harness and every flag (`[--counts|--timed] [--shape <name>]... [--dialects
sqlite,postgres] [--source] [--out <dir>] [--no-budgets] [--wait]`) are documented in
`docs/infrastructure/testing/performance-check.md`. A `--source` run is labelled and is never a
reported number. After a write, only document loads and the batched re-read are budgeted. A
page load also holds its read batches and its reads ahead (2026-11-26).

**[now] Another user's burst** (`portal-islands`, scenario `row-burst`, 2026-11-27): one batch of
100 tasks by a second user reaching the reader's open page holds its document loads (0), the
connections opened for it (0, it rides the page's one), the `resync` frames (0 at 100 rows) and the
writer's own statements for the batch; the row frames (100) and the page's re-reads are reported.
**Not counted: the statements the server issues on behalf of the connection** (the standing check
of DEC-1675 Amendment 1 point 6): the server counts statements only inside a request, so that
bound is held by its unit contract alone until an engine seam gives the connection's delivery its
own counted box (`spec-implementer`); the per-frame row judging costs no statement by
construction. A lane touching the page connection, its delivery or its standing check runs
`bun run perf:check --counts --shape portal-islands --wait`.

**[now] Ceilings that must return.** A ceiling the instrument had wrong, or one the product
owner ruled accepted until a named change removes its cost, is raised by hand by the
toolchain owner, with a `mustReturn` entry in `scripts/baselines/perf-budgets.json` (target, day,
reason, the change that removes the cost); an implementer lane never edits that file, it reports
the overrun. Every verdict prints the open entries, and the change named in one runs
`bun run perf:budgets --require-returned` after banking its counts. **Four are open** (DEC-1670
point 40): the
`html-bytes` ceilings of `crm-readmodel/dashboard-load` (102,400, target 101,376) and
`crm-readmodel/pipeline-load` (50,176, target 48,128) on both engines, raised for the inline
page-connection script every signed-in page that reads a table now carries, until
`APP-PAGES-ROW-EVENTS-020` takes it out of the document; they are then lowered by hand, the
ratchet cannot reach them.

**[now] A page's document statements are gated warm.** Every page-load scenario loads its page
twice in the same session against the same process: the second load's count is
`sql-statements-document-warm`, the budgeted row; the first's is `sql-statements-document-cold`,
reported beside it and never a ceiling (it holds what a process pays once, so it depends on what
the run served before). The acceptance of the page data plan (DEC-1670 point 37: 20, 19 and 10 warm statements,
and the three byte ceilings) is held by the baseline and by a unit test of it. Every run boots servers and holds the machine lock, so it always takes `--wait`. The performance check is never
part of `bun run quality`, and the `@perf` measurements never join `@regression`
(`docs/architecture/e2e-scope.md`). They are `specs/perf/*.perf.ts`, never `*.spec.ts`, and carry
only `@perf`: they are an instrument, not acceptance tests, and map to no user story.

## 11. Who decides what

| Question                                                                   | Owner                       |
| -------------------------------------------------------------------------- | --------------------------- |
| A product shape (what refreshes, a target, a read-model option)            | `product-specs-architect`   |
| The plan, the cache, the write contract, the gates, the harness, this file | `repo-toolchain-architect`  |
| Implementation in `src/`                                                   | `spec-implementer`          |
| Waterfalls, double reads, unannounced writes, the cache security audit     | `codebase-refactor-auditor` |
| The four records' signatures, and the ADR-039 exception entry              | the founder                 |
