# Performance check (`bun run perf:check`)

> **Purpose**: measure what a page costs on the wire, in SQL and in time, on synthetic app
> shapes, so each wave of the engine-owned data loading programme is judged against numbers.
> **Command**: `bun run perf:check [--counts|--timed] [--shape <name>]... [--dialects sqlite,postgres] [--source] [--out <dir>] [--no-budgets] [--wait] [--load-max <n>] [--quiet-wait <s>] [--same-account] [--people-roles <a,b>] [--pool-max <n>]`
> **Two builds compared**: `bun run perf:alternate <refA> <refB> [--runs 2] [perf:check flags]`
> **Gate**: counts are held by a shrink-only ratchet (`scripts/baselines/perf-budgets.json`);
> timings are reported, never gated. Neither is a step of `bun run quality`.

## At a glance

| Piece                                                     | Path                                                                                                                                                                      |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The program (Effect, over `scripts/lib/effect/`)          | `scripts/harness/perf-check/perf-check.ts`                                                                                                                                |
| Argument parsing, report and summary (pure)               | `scripts/harness/perf-check/perf-args.ts`, `perf-report.ts`                                                                                                               |
| The measurements (tag `@perf`, Playwright project `perf`) | `specs/perf/*.perf.ts`                                                                                                                                                    |
| The instruments and the scenarios                         | `specs/perf/_perf-measure.ts`, `_perf-scenarios.ts`, `_perf-record.ts`                                                                                                    |
| The shapes                                                | `specs/perf/shapes/{control,crm-readmodel,portal-islands,raw-read,children-list-windows,organizations,bucket-files}.ts`; `automation-fanout` declares its app in its spec |
| The budget model and verdict                              | `scripts/lib/perf-budgets.ts`, `scripts/quality/check-perf-budgets.ts` (`bun run perf:budgets`)                                                                           |
| The ceilings                                              | `scripts/baselines/perf-budgets.json`                                                                                                                                     |
| Output (gitignored)                                       | `perf-results/perf-report.json`, `perf-summary.md`, `perf-rows.jsonl`, `perf-requests.jsonl` (the request lists)                                                          |
| CI                                                        | `Performance Check (counts)` in `ci.yml`, `performance.yml` (timed) — [workflows](../cicd/workflows.md)                                                                   |

## How a run works

0. The commit is read once, before anything is built or measured (`git rev-parse --short HEAD`,
   10 s at most). It labels the report and decides nothing: if git does not answer (a `git gc`
   or a repack holding the repository every worktree shares), the report records `unknown`, a
   line on stderr says so, and the run goes on. A report whose commit is `unknown` is a valid
   measurement and is not one to cite by commit.
1. Unless `--source`, `build:binary:ensure` makes `./sovrium` current, and the specs' servers run
   it (`SOVRIUM_E2E_BINARY`, the ADR-047 D3 resolver). **Only a binary run is a reported number.**
   `--source` is for iterating: every row and the summary say `source`.
2. The specs run through the E2E wrapper (`scripts/dev/e2e-run.ts`). The `@perf` tier is exempt
   from its path guard (a path-less `--grep=@perf` is not "the whole suite") but **always takes
   the machine-wide lock**, a single file included: a measurement taken beside a quality run or
   a sweep measures that run. `--wait` queues; without it a held lock refuses (exit 1).
3. Each spec boots its server through the ordinary fixtures (`startServerWithSchema`, the
   PostgreSQL container of the E2E global setup, `SOVRIUM_DB_QUERY_HEADER=on`), seeds its shape
   from a fixed-seed generator, signs a user in, and writes one JSON line per measured value.
   The specs run on one worker (`--workers=1`): shapes measured side by side measure each
   other.
4. The program writes the JSON report and the markdown summary, and in counts mode runs the
   budget verdict. Exit 0 green; 1 a breach, a failed spec or a missing shape; 2 a refused
   command line.

The `@perf` tier is outside `@regression`, outside the full suite and outside every domain sweep:
the `chromium` project ignores `specs/perf/`, and CI's sweep greps `@regression|@packaging`.

**Why `*.perf.ts` and not `*.spec.ts`.** A measurement is an instrument, not an acceptance test:
it carries only `@perf`, maps to no user story and asserts no product behaviour. Every acceptance
gate keys on `*.spec.ts` (the root `testMatch`, the progress validator's two spec walkers, Spec Id
Uniqueness, the Smart E2E mapping), so the suffix keeps all of them out by construction; only the
`perf` project collects `**/*.perf.ts`. A `@regression` tag on a file here would be collected by
the `perf` project on CI's `--grep "@regression|@packaging"` run, which is why the files carry
neither `@spec` nor `@regression`. The test titles are the row keys of the budget baseline:
renaming a test changes its ceilings.

## The shapes

Generic names, nothing copied from any real app (`specs/` is public). Business
options only: tables, fields, pages, components, bindings, forms and automations. No loading,
refresh, cache or navigation key is set anywhere, so a shape measures the engine's defaults and
keeps validating as such keys leave the schema.

| Shape            | What it holds                                                                                                                                                                                                                                                                                                                                                                                            | What it is for                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `control`        | one page saying hello                                                                                                                                                                                                                                                                                                                                                                                    | divides the machine out of every timing                     |
| `crm-readmodel`  | 13 tables, ~5,000 seeded rows; a dashboard of 8 KPIs, 2 charts and a list; a pipeline page; a page whose grid reads a webhook automation as a `system` source, whose code step makes **40 sequential record calls**; an empty code step; four pages of one element each the server carries whole (a board, a view-bound list, a KPI with a sparkline, two KPIs read from the app's own records endpoint) | KPI-heavy pages and the automation-as-read-model pattern    |
| `portal-islands` | a staff portal: every page carries the sidebar (with a section-only entry), 6 KPIs, 3 lists (2 inside containers), a grid over 300 tasks, two dialog forms and a scripted-action button                                                                                                                                                                                                                  | navigation, revisit, back/forward, writes and their refresh |
| `raw-read`       | one table of 120 rows with no row rule, in an app declaring a role and a group; a signed-in member reads it through the records API, no page                                                                                                                                                                                                                                                             | the identity cost of a plain records read (ADR-070 D8)      |

**`children-list-windows`** (2026-12-15, `specs/perf/children-list-windows.perf.ts`, app in
`specs/perf/shapes/children-list-windows.ts`): nine projects listed from `children`, three a
window, paged by Load more through a window in the page address (DEC-1821 Amendment 2), each row
drawing its tasks through a nested list filtered on an `integer` field; public tables, so no
statement is identity. Held warm on both engines: `first-window` `sql-statements-document-warm`
3; `window-change` (one Load more once loaded, after the same change once unmeasured)
`requests-after-load` 1 (every request the page sends, the region partial included:
`api-requests` counts `/api/` only), `document-loads` 0, `sql-statements-region` 3;
`second-window` `sql-statements-document-warm` 3. The 3 are the list's rows, its one count and one
batched read for the nested list; the spec also asserts a window change runs what the first window
runs. **Its first finding, closed the same day**: it measured 5 for the first window and 8 for a
window change (the third window's page 11). The nested list was never batched at any window:
`render/resolve/nested-list-batch.ts` merged a nested list's copies only when they filtered on `id`
or a relationship, so each row read its own tasks. Integer filters now share the one batched read
(2026-12-15), and the six statement ceilings came down from 5 to 3.

**`organizations`** (2026-12-23, `specs/perf/organizations.perf.ts`, app in
`specs/perf/shapes/organizations.ts`): what `auth.organizations` costs (ADR-185 D6). Two
organisations with one person in each and 120 records apiece, beside the SAME app without the key,
whose scenarios end in `:key-off`. One member reads a page of records right after an identity moved
(`first-read`), reads it and one record again (`repeat-read`), creates a record (`own-write`),
creates one naming a record it links to (`linked-write`) and loads the page drawing the table
(`load`). The spec ASSERTS the decided cost, so a regression fails the run whatever the ceilings
say: one statement more than without the key on the first request, one more on a write naming linked
records (it asks whether they are of the caller's organisation, once per table), and none on any
other. The linked write runs on the same two apps with a second table, so the page weighed by `load`
stays that of one table.

`people-load` (2026-12-25) weighs the page an organisation's people are listed on, on an app of its
own for the same reason: `organization-people` alone under a heading, opened by the owner of 63. It
is the heaviest page a block of an organisation draws: the server draws the 50 lines of the first
page, and an owner's line carries a menu a member's does not. So a byte added to a line shows 50
times, and the ceiling holds the line as much as the page. First measured at 116,164 B on
both engines, from the binary.

On PostgreSQL it also holds two live connections open, in each of the two apps, and measures what one
adds to a change it carries, as reads of `auth.user`, `auth.session` and `auth.member`: once an
identity moved since it was last judged (`live:judged`) and when nothing moved (`live:remembered`).
The key's own share is the difference between the two apps (`:key-cost`), at most 3 and 0, asserted
by the spec and held by a hand-written ceiling. The absolute figures are budgeted beside it, for both
apps: a connection also reads its session's limits at each change, with the key or without it, and a
difference alone would let that part grow unseen. The absolute ceilings are what was measured, so
they only go down; a rise in the shared part turns them red and leaves the key's share as it was. No counter of the
engine attributes a statement to a connection, so the figure is a difference: the same change is made
with no connection open, then with two, and the database's own scan counters
(`pg_stat_user_tables`) are read once each backend has reported them, up to ten seconds after it went
idle. SQLite has no such counter, so it records no live row. This adds about two minutes to a
PostgreSQL run.

**`bucket-files`** (2026-12-27, `specs/perf/bucket-files.perf.ts`, app in
`specs/perf/shapes/bucket-files.ts`): what the server asks its database before it lists a bucket's
files or serves one, to a signed-in member through the buckets API, with no page. Every count is of
the second request. First measured, the same on both engines:

| Scenario               | Statements | What is read                                                                                    |
| ---------------------- | ---------- | ----------------------------------------------------------------------------------------------- |
| `listing`              | 2          | a page of 30 files in a bucket with a download condition; a statement per file would show as 30 |
| `download:conditioned` | 2          | one file of that bucket                                                                         |
| `download:plain`       | 1          | one file of a private bucket with no condition                                                  |
| `download:signed-mark` | 6          | the drawing of a signature given on a record: it opens for whoever reads that record and field  |

Not measured: a file a signing request keeps (it needs a mailed link and a signer) and a run's
screenshot (it needs a browser step). Both are judged by the same module as the drawing,
`engine-file-owner.ts`.

**How the ceilings of `organizations` are set.** The two live ceilings are the bars of the decision and were written by
hand. Every other one is admitted at its measured value from the first run on both engines
(`bun run perf:check --counts --shape organizations --dialects sqlite,postgres --wait`, then
`bun run perf:budgets --update-baseline`), and only lowered after that. Until that run its other
values are reported as `unbudgeted`, which fails the verdict: admit them in the change that lands the
shape on `main`.

### Opt-in held shapes

`automation-fanout` (`specs/perf/automation-fanout.perf.ts`, `PERF_OPT_IN_SHAPES` in
`perf-args.ts`) runs only when named, yet its counts are held like a default shape's. It boots its
own server per engine and drains 330 automation runs (about a minute each), so CI's `perf-check`
does not pay it; the release preflight's `perf-counts` stage and a wave close name it:

    bun run perf:check --counts --shape automation-fanout --dialects sqlite,postgres --wait

Three record automations watch one table; a batch of 10 creates, then 100 writes each from its own
request. It ASSERTS what is a fact rather than a cost (a failed assertion fails the run): every
gauge of work outside a request back to 0 after the drain, the runs by status exact, each record's
writes logged in order, and a batch's runs overlapping (`runs-active-peak` at least 2). It HOLDS
dispatch statements per 100 record events, the one count both engines repeat exactly; statements
per 100 runs ended `success` and `skipped` are reported (repeated exactly on SQLite, not on
PostgreSQL, 2026-12-09), as are definition reads per run (PostgreSQL only), the drain time and
the load average. Design and instruments:
`docs/architecture/patterns/measuring-work-outside-a-request.md` §5.

**Its timed variant: how soon a run starts** (2026-12-10, `specs/perf/_automation-start.ts`).
With `--timed` the shape measures, instead of the counts above, the bar of the promise: a run
started within 1 s of a one-row write, 5 s of a 100-row write and 60 s of a 10,000-row write.
One automation with a single step that ends the run watches one table on create; on a fresh
server per engine it writes 1 row, a batch of 100, then 10,000 rows as ten batches of 1,000 (the
batch ceiling) sent one after the other. A row's commit is its batch's answer arriving (the
answer is sent after the commit); a run's start is its `started_at`, on the same machine's
clock. Per write: `start-after-commit-p50`, `-p95`, `-max` over its runs, each against its own
batch's answer, and `last-start-after-last-commit`, the figure the promise bounds; counts
`runs`, `runs-not-started`, `write-answers-not-2xx`, `drained`. Clocks reported, never held.

    bun run perf:check --timed --shape automation-fanout --dialects sqlite,postgres --wait

**`automation-run-bar`: a run's own bookkeeping, held at the bar** (2026-12-11,
`specs/perf/automation-run-bar.perf.ts`, opt-in and held like `automation-fanout`). The decisions
set what a run's bookkeeping may cost: 4 statements admitted at once, 1 more when it queued, 2 more
at `concurrency.limit: 1` on PostgreSQL (DEC-1777 C, DEC-1780 point 8 (f), DEC-1787 point 4).
`automation-fanout` held none of it: its per-run figures include its steps' writes and moved between
identical PostgreSQL runs, so they are reported. Here every measured run stops at its first step
(a filter, ending `skipped`), so its statements are its bookkeeping alone, per 100 runs over 20 runs.
Two automations: `default-limit` (no `concurrency`, the default of 5) and `limit-one`. `admitted`:
one record at a time, each run drained first. `queued`: the slots are first taken by blocker runs
(a record marked `hold` passes the filter into a 3 s delay), then 20 records are written, each its
own request, all at once; all 20 runs must be queued behind the blockers (`queued-at-write`,
asserted; a batch request queues only its first run, its events being dispatched in turn). A run
whose claim replaces a stalled one is not measured.

| Ceiling (per 100 runs) | SQLite admitted / queued | PostgreSQL admitted / queued | The bar      |
| ---------------------- | ------------------------ | ---------------------------- | ------------ |
| `default-limit`        | 400 / 500                | 400 / 500                    | 400 / 500    |
| `limit-one`            | 400 / 500                | 600 / 600                    | PG 600 / 600 |

First run on both engines, 2026-12-11; a unit test (`scripts/lib/perf-budgets.test.ts`) fails if a
ceiling is ever above the bar. A queued limit-1 run on PostgreSQL measured 6, at its bar: DEC-1780
point 8 (f) was corrected to 6, the claim being the statement that moves the run from queued to
running.

    bun run perf:check --counts --shape automation-run-bar --dialects sqlite,postgres --wait

### Load shapes: opt-in, report-only

The `load-*` shapes are synthetic models of large business apps, measured at 1k, 10k and 100k
rows. They show how the engine scales. They are never part of the default run: a plain
`bun run perf:check --counts --wait` (the wave-close gate, `performance` in `ci.yml`,
`perf-timed` in `performance.yml`) runs the default shapes above and nothing else. A load shape
runs only when you name it with `--shape`.

Their rows are **report-only**, even in counts mode without `--no-budgets`. The verdict never
holds them to a ceiling and never lists them as `unbudgeted` or `unmeasured`; it prints how many
there were. `perf:budgets --update-baseline` never writes a ceiling for one, and drops any
written by hand. The rule is the `load-` prefix (`isReportOnlyShape` in
`scripts/lib/perf-budgets.ts`), so a new load shape needs no edit there.

Run them **one at a time**. The rows to seed come from `SOVRIUM_PERF_LOAD_SCALES` (for example
`1000,10000`), which the spec reads from the environment `perf:check` passes on. Unset, a shape
runs at 1,000 and 10,000 rows, and `load-wide-table` also at 100,000 (`loadShape(…, { scales })`),
the size at which a list read over the view took over a second.

A size the rig cannot serve (a refused boot, a seed or a body that threw) is a row such as
`boot-error`, and the test passes so the next size still runs. `perf:check` prints every such row
under `HARNESS ERRORS` on stderr and at the head of `perf-summary.md`, with `(nothing measured at
that size)` when no value of that size exists: a missing value there is not a measurement. The
exit code does not change for one. A run made only
of load shapes gets a 180-minute Playwright wall instead of 60 (`SOVRIUM_PERF_LOAD_RUN`, set by
`perf-check.ts`, `specs/fixtures/suite-budget.ts`). A run that mixes in a default shape keeps 60.

| Shape                  | Spec file                                 |
| ---------------------- | ----------------------------------------- |
| `load-wide-table`      | `specs/perf/load-wide-table.perf.ts`      |
| `load-relations`       | `specs/perf/load-relations.perf.ts`       |
| `load-dashboard`       | `specs/perf/load-dashboard.perf.ts`       |
| `load-views`           | `specs/perf/load-views.perf.ts`           |
| `load-permissions`     | `specs/perf/load-permissions.perf.ts`     |
| `load-writes`          | `specs/perf/load-writes.perf.ts`          |
| `load-search`          | `specs/perf/load-search.perf.ts`          |
| `load-console`         | `specs/perf/load-console.perf.ts`         |
| `load-boot`            | `specs/perf/load-boot.perf.ts`            |
| `load-concurrency`     | `specs/perf/load-concurrency.perf.ts`     |
| `load-people`          | `specs/perf/load-people.perf.ts`          |
| `load-grid-sort-burst` | `specs/perf/load-grid-sort-burst.perf.ts` |
| `load-saves`           | `specs/perf/load-saves.perf.ts`           |
| `load-steady`          | `specs/perf/load-steady.perf.ts`          |
| `load-computed-sort`   | `specs/perf/load-computed-sort.perf.ts`   |

```bash
SOVRIUM_PERF_LOAD_SCALES=1000,10000 bun run perf:check --counts --shape load-wide-table --wait
```

`load-concurrency` (2026-12-09) holds the concurrency scenarios ADR-073 D9 and ADR-074 owe the rig,
at 10,000 and 100,000 rows, on a heavy read picked at each size as the slower of two candidates
(`heavy-pick`) and never answered from memory (each ask carries a filter no other carried): S1 (one heavy read, then 10 and 50 cheap reads while it runs: answers
by status, statements per cheap read, `heavy-still-running-at-last-cheap`), S2 (50 and, since 2026-12-10, 200 heavy
reads spread over one second, 200 being past the 64 requests admitted at once so the queue fills
whatever the read costs: answers by status, `refused-with-retry-after` and
`refused-without-retry-after`, the server's `server-refused`, `server-queued-peak`,
`server-active-peak` and `sqlite-readers-active-peak`) and the cancellation of a heavy read whose client leaves
after a tenth of its time (`abandoned-peak`, `abandoned-after-quiet`, `statement-timeouts`, and a cheap read at
once after the abandon). A state that should be zero is a recorded count, never an assertion. The
SQLite reader rows (`sqlite-readers-active-after-abandon`, `sqlite-readers-limit`) fill since the
reader pool of ADR-074 landed (2026-12-09, SQLite, 10k and 100k: limit 4, 0 readers held after the
abandon, `abandoned-after-quiet` 0; the whole shape ran in 39 s under a load of 28 to 33). Since
the heavy read itself became fast (37 ms at 10k, 397 ms at 100k), S2's 50 arrivals no longer
fill the queue (`server-queued-peak` 0): S2 now sends 200 (above), and S5 is its own shape.

`load-people` (2026-12-10) is S5, the scenario that judges the crowd figure (DEC-1791: arrivals in
the same second, 200 on PostgreSQL, 50 on SQLite, everyone within N s, N set by this shape), at
100,000 rows: that many sessions arrive within one second, each loads
`/projects` (the document, read as it arrives) then sorts its grid on one of its 14 columns, one
direction or the other (28 questions, each asked by several people). **Since 2026-12-11 each
session is a person of their own** (`specs/perf/_load-people.ts`): N distinct accounts, all
admins unless `--people-roles admin,member` gives roles in turn, made before the window and never
inside it (`distinct-people: 200`, `people-roles`, `people-seat-ms`). Until then every session
carried the one admin's cookie, which made kept answers look shared between people (a kept answer
names its account: a real team pays one read per person per question) and spent one person's
read budget for 200 (1 to 3 sorts answered `429` on faster builds). `--same-account` keeps that
variant, so the week's figures stay comparable (`distinct-people: 1`). How the accounts are made:
the sign-up route allows 20 per client address per minute and every person comes from the
loopback, so the rig restarts the server on its database with `RATE_LIMIT_WINDOW_SECONDS=1`, signs
the people up at 15 a second, sets their roles in one statement, and restarts it again with the
run's own environment before anything is measured. Counts: answers by status and by kind
(`<page|interaction>-admission-busy`, `-idle-guard`, `-rate-limited`, told apart by status and,
for a `503`, the idle guard's own words), page and interaction apart; `503`s with and without
`Retry-After`; `page-without-grid` (a signed-out page, 0); the peaks, sampled every 100 ms, of
the requests admitted at once (`admission-active-peak`), queued by class
(`admission-queued-peak-<class>`), the SQLite readers in use, set aside and waiting, the
statements waiting at SQLite's writer gate and for a PostgreSQL connection
(`db-pool-waiting-peak`); the window's server rows (below). Clocks: `first-content`, `ready` and
`interaction` at p50 and p95. A session is an HTTP client (no script, stylesheet or page
connection) carrying its account's cookie and the browser's user agent (a session is bound to it).

`load-saves` (2026-12-11) is the `load-people` burst with saves inside it: one person in four, as
they arrive, saves a new request as themselves (`POST /api/tables/requests/records`): 50 saves in
the 200-person burst, 13 in SQLite's 50. Rows: the burst's own, then `save-status-*`,
`save-<kind>`, `saves-sent`, `save-p50`/`-p95`/`-max` (sent to answered: the `201` is sent once the
row is committed), `saves-stored` (counted in the database after the window), and the verdict on
DEC-1782 A1's two conditions, also printed as one line: `save-verdict-all-stored-and-201`,
`save-verdict-p95-within-first-content-p95` (the saves' p95 at or under the same run's
first-content p95) and `save-verdict-reserve-reopens` (1 when either fails: the measurement that
reopens the save reserve).

`load-steady` (2026-12-11) judges the steady figure (DEC-1791: on one server of 2 vCPU and 4 GB
with its database on the same machine, 200 people working together on PostgreSQL and 50 on
SQLite, at 100,000 records, see every page's first content within 1 s, ready within 3 s, and each
action answered within 0.3 s, at the 95th percentile). It is a working day rather than a crowd at
the door: 200 distinct people
on PostgreSQL (50 on SQLite) arrive over ten minutes (`SOVRIUM_PERF_STEADY_ARRIVAL_S`, 600) at
fixed-seed times, and each works for about a minute, 5 to 15 s of thought between steps: opens
the page, sorts, filters on status, opens a record, sorts again, saves once (one person in
three), opens the page again. Some twenty people are at work at any moment. Rows over the whole
window: `first-content`, `ready`, `interaction` and `save` at `-count`, `-p50`, `-p95`, `-max`;
answers by status and kind for pages, interactions and saves; `saves-stored`; `window-ms`; the
window's server rows. About 12 minutes a run.

`load-computed-sort` (2026-12-11) asks the sorts on the grid's count and rollup columns
(`entry_count`, `billable_count`, `total_hours`, `total_cost`, both directions) alone, at 10,000
and 100,000 rows, each from a quiet server under the gate, twice: `sort-<field>-<direction>` (the
first ask, computed) and `…-repeat` (the second, which a build that keeps a reader's sorts
answers from memory), each with `measureApiCall`'s rows. The plan is captured once per engine
and size: the engine's own statement for the first sort, caught in flight on PostgreSQL, and the
`explain-sort-count-50` / `explain-sort-rollup-50` rows of a hand-written statement of the same
shape (text in `explain-load-computed-sort-<engine>-<size>.txt`). In the 200-person burst these
sorts took 3 to 5 s each at 100,000 rows on PostgreSQL; here they are measured without the queue.

`--pool-max <n>` sets `DATABASE_POOL_MAX` on every load server of the run (`boot db-pool-max`, or
`db-pool-max-default: 1` when unset): the burst at 16 and 24 connections beside the default is
`--shape load-people --pool-max 16`, then `24`, then neither.

`load-grid-sort-burst` (2026-12-10): on the workspace at 100,000 rows a reader clicks the projects
grid's `Company` sort header (a lookup) five times within one second, 200 ms apart. Counts: the
grid's reads sent (the bar: one per sort), those a later read superseded before they ended, split
into answered (work nobody waited for) and aborted, the statements of the last sort's read (the
bar: at most 4) and of the burst. Clocks: last click to last answer (`input-to-settled-ms`, against
the 300 ms bar), the server's handler time over the burst. It judges DL4.3: while no grid read
passes its signal, `superseded-aborted` is 0.

How a load scenario is framed (`specs/perf/_load-measure.ts`), so a slow one is attributed to
itself and a clock is read beside the load it was taken under:

| Row (per scenario)                      | What it says                                                                                                                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quiet-wait-ms`                         | How long the scenario waited for a health read under 200 ms before starting. Long means the previous scenario was still holding the server.                                                        |
| `load-gate-max` / `load-gate-wait-ms`   | Timed runs: the gate the window started under (`--load-max`, 10) and how long it waited for the one-minute load to fall to it. `load-gate-refused: 1`: it never did, nothing was measured.         |
| `loadavg-start` / `loadavg-end`         | The machine's one-minute load average around the scenario.                                                                                                                                         |
| `server-handler-ms`, `server-db-ms`     | The server's own handler and record-seam database time over the scenario, from its metrics endpoint (the data API sends no `Server-Timing`). `wall − server-handler-ms` is queueing.               |
| `timed-out` / `<pass>-timed-out`        | The answer did not come within 150 s (`LOAD_TIMEOUT_MS`); `wall` / `waited-ms` holds the time waited. Never a blank cell.                                                                          |
| `health-during-max-ms`                  | The slowest health read sent once a second while an API call was in flight: a few ms when the server answered other work, about the call's own time when it did not.                               |
| `<pass>-load-*` / `<pass>-scroll-*`     | A page's requests, rows, statements and DOM before any scroll, and what the scroll pass added; `scroll-capped: 1` when it stopped at its 40-step cap.                                              |
| `<pass>-js-bytes-decoded` / `-transfer` | Script bytes as decoded and as sent; the resource-timing buffer is raised so no entry is dropped (`resource-entries`).                                                                             |
| `<pass>-load-loaf-*`                    | Long-animation-frame blocking and script time of the new document (replaces the cross-document `main-thread-*` delta, which was not a measurement).                                                |
| `explain-*`                             | Diagnosis: the plan and the direct time of a statement shaped like the engine's, on the shape's own database (`_load-explain.ts`); the plans are written to `explain-<shape>-<engine>-<size>.txt`. |

**A single run above the load gate is not a result.** The same code serves a very different number
of pages depending only on the machine's load; only runs alternated below
about load 10 agree. So a **timed** run of load shapes is load-gated: `perf:check` first waits,
**before it takes the machine lock**, for the one-minute load to be at or under `--load-max` (10,
printed at the head of the summary), at most `--quiet-wait` seconds (600); a machine that never
got there exits **3, machine not quiet**: nothing measured, no lock taken, not a pass. Inside the
run each window waits one more minute at most (`SOVRIUM_PERF_LOAD_WAIT_S`, added to the test's
one-hour budget), prints the load at its start and end, and is refused past that
(`load-gate-refused`, listed under `REFUSED BY THE LOAD GATE`, exit 3). The waits are short on
purpose: the run holds the lock every sweep queues on. **A counts run is never gated**: a count does
not depend on the load. Raising `--load-max`
is a choice the report states, never a fix.
A comparison of two builds is `bun run perf:alternate <refA> <refB> --runs 2 [flags]`
(`scripts/harness/perf-check/perf-alternate.ts`): each ref in a throwaway worktree, runs in the
order A, B, B, A, each timed run waiting for the same gate before its lock, every row side by side in
`<out>/alternate-summary.md`, the worktrees removed after.

The people shapes (`load-people`, `load-saves`, `load-steady`) read their window's server side
honestly (`specs/perf/_load-window.ts`). A cell reading `n/a` means the server under test writes
no such series: unknown, never 0.

| Row (per window)                                                      | What it says                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server-requests`, `server-requests-route-<route>`                    | Requests the server served over the window, and by route. The health probes are left out by route; the rig's metrics reads are counted by no route at all (`rig-metrics-reads` says how many it made).                                              |
| `server-db-ms-per-request`                                            | The record seam's clock over requests. It starts before a statement has a connection: execution AND waiting. Read the two rows below for each apart.                                                                                                |
| `db-exec-ms`, `db-exec-ms-per-request`                                | PostgreSQL: the time the database's own backends spent executing statements (`pg_stat_database.active_time`, read 11 s after each edge so idle backends have reported). SQLite keeps no such clock: `n/a`.                                          |
| `db-wait-statement-ms`, `db-wait-ms-per-request`                      | The waiting gauge (`db_pool_waiting` on PostgreSQL, `db_sqlite_readers_waiting` on SQLite) integrated over the window, sampled every 100 ms: statement-milliseconds spent waiting for a connection or a reader. `n/a` on a build without the gauge. |
| `admission-refused-<class>`, `-early-<class>`, `-at-deadline-<class>` | Busy answers by class: all of them, those the line gave early (`http_admission_refused_early_total`), and the rest, at the deadline. `n/a` on a build without the early count.                                                                      |
| `<kind>-admission-busy`, `-idle-guard`, `-rate-limited`, `-other`     | The client's side: each answer classed by status and, for a `503`, the idle guard's own words (`request-idle-cut.ts`); `rate-limited` is a `429`.                                                                                                   |
| `sort-computations`                                                   | `n/a`: no server counter tells a read answered from memory from one computed (specified for `spec-implementer`: a counter `db_read_answers_total{source="kept"\|"computed"}` incremented where the read-set cache answers or misses).               |

Each page load writes its request list to `perf-requests.jsonl` (route with ids replaced, phase
`load` or `scroll`, status, statements, rows, duration). The report names the run
(`SOVRIUM_PERF_RUN`), the commit the binary was built from, and the load average at start and end.

## What is measured

**Definitions** (stated once, in `specs/perf/_perf-measure.ts`):

- _After load_: after `load`, after the page is scrolled through to its end and back to the
  top, and after 500 ms without an API request in flight. `scrollThrough` holds **each
  position** (one screen at a time, then the top) until the browser has rendered it (two
  animation frames) and the network has then been quiet for 500 ms **counted from the scroll**,
  not from the last request. So at every position every island mounted on visibility has
  mounted and everything an element sends when it comes into view (a grid reading its next page
  once its pager is in view) has been sent, on every run.
- _Whose requests a page load counts_: only those its **own** document sent. The log starts
  before `page.goto`, so it also sees what the outgoing document sends while the navigation is
  under way; a page load keeps the requests started after its document's answer, in the
  browser's event order (`seq` against the document's `answeredSeq`, the ordering the grid
  writes use).
- _Read ahead_: a request marked `X-Sovrium-Prefetch: 1`. A page load counts reads ahead in
  `read-ahead-reads-after-load` and keeps them out of its own counts (requests, records reads,
  planned keys, SQL), so "after load" stays the page's own data cost. The grid's read-ahead
  sends the header. Budgeted: 1 where a grid's pager comes
  into view during the load's scroll (`portal-islands/load`, `crm-readmodel/pipeline-load`),
  0 elsewhere.
- _Read batches_: `read-batches-after-load`, the `POST /api/reads` the page's islands sent: 1
  when the mount batch holds, more when it split. Budgeted: 1 where a page
  batches its islands' mount reads, 0 elsewhere. `api-requests-after-load` holds the same
  requests but cannot tell a batch split in two from two islands reading.
- _Planned key refetched_: a browser read of a table the server already drew data for in the
  document (an island host marked `data-island-drawn`). Table granularity. A read ahead is not
  one: the server never drew the page it reads.
- _Warm and cold_ (a page load's document statements, since 2026-11-27): every page-load
  scenario loads its page **twice** in the same browser session against the same server process.
  The first load is settled like any other, then discarded, except for its document's statement
  count, recorded as **`sql-statements-document-cold`: reported, never budgeted**. The second
  load is the one measured: its document's statements are **`sql-statements-document-warm`, the
  gated row**, and every other page-load metric (bytes, islands, requests after load, reads ahead)
  is the second load's too. Warm is what DEC-1670 point 37 accepts on: the same page already
  served once by the same process. Cold adds what a process pays once (the catalogue probes, one
  per table, and on a fresh server the statements that create the signing key), so it depends on
  what the run served before: `crm-readmodel/pipeline-load` is loaded after the dashboard and
  its cold count equals its warm one. That dependence is why cold is not a ceiling. The one-load
  metric both replace, `sql-statements-document`, is gone, with its ceilings.
- _SQL statements_: the `X-Sovrium-Db-Queries` header (off by default for anti-enumeration; the
  check's own servers turn it on). Present on documents and API answers; absent on an answer
  that threw before the count was taken.
- _Document loads_: main-frame navigation requests after an interaction.
- `null` / "not reached": the state was never reached within the limit (5 s for a write to
  show). It is a measurement, today's value for several scenarios, not a failure.

**Counts mode** (`--counts`, the default):

| Scenario                                                                                                                             | Shape                     | Metrics                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load`, `dashboard-load`, `pipeline-load`, `readmodel-load`, `board-load`, `view-list-load`, `sparkline-load`, `system-figures-load` | all                       | decoded HTML bytes, island props bytes, islands, drawn islands, module preloads, API requests after load by kind (records, aggregate, automation, other), planned keys refetched, SQL statements of the document (warm, gated; cold, reported) and of the API requests                                                                                                                                                                                                                                                             |
| `navigation`                                                                                                                         | portal                    | document loads, requests, SQL; whether the section-only entry shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `revisit`, `back-forward`                                                                                                            | portal, crm               | document loads, requests, SQL, and the requests **answered before the page was visible** (`answered-before-visible`: 0 when the page is shown from what the browser holds, even if it reads again behind it, which the plain request count cannot tell apart; both instants are read in the page, on the browser's clock, by `specs/perf/_perf-visible.ts`, and the re-read of a page the engine marked `data-revisit="pending"` never counts)                                                                                     |
| `filter-page:read-ahead`                                                                                                             | portal                    | the grid and its pager coming into view: the mount's read and the next page read ahead                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `filter-page`                                                                                                                        | portal                    | turning to the page read ahead: requests, SQL (the read ahead of the page after)                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `filter-page:filter`                                                                                                                 | portal                    | a filter (`status is done`) added in the task desk's filter bar and read by its grid: requests, SQL                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `write-refresh:grid-edit`, `-grid-delete`, `-grid-create`                                                                            | portal                    | a write in the task desk's grid: document loads (0), requests started after the write's answer, and the batched re-reads among them (`POST /api/reads`, the figures the write concerned: 1)                                                                                                                                                                                                                                                                                                                                        |
| `own-write`, `write-refresh:dialog-form`, `write-refresh:fetch-action`                                                               | portal                    | document loads, requests after the write, whether the concerned KPI refreshed                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `two-contexts`, `write-refresh:other-user`                                                                                           | portal                    | another user's write: requests on the reader's page, whether her KPI refreshed                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `row-burst`                                                                                                                          | portal                    | another user's batch of 100 new tasks reaching the reader's open page over its one connection (DEC-1675): the row frames it is sent (`row-frames`, 100, reported), the frames that were a `resync` (`resync-frames`, 0), the connections opened for it (`connections-opened`, 0) and on the page (`page-connections`, 1), document loads, the requests her page made in answer, whether her KPI refreshed, and the writer's own statements for the batch (`sql-statements-writer`, from the batch answer's `X-Sovrium-Db-Queries`) |
| `repeat-read`                                                                                                                        | raw-read                  | `sql-statements-record-read` and `sql-statements-list-read`: the statements of a member's SECOND read of one record and of one page (after a first read since sign-in), from the `X-Sovrium-Db-Queries` header of the API answer                                                                                                                                                                                                                                                                                                   |
| `first-read`, `repeat-read`, `own-write`, `linked-write` (each also `:key-off`)                                                      | organizations             | the statements of a member's first page of records after an identity moved, of the same page and one record read again, of one record created, and of one created that names a record it links to; with and without `auth.organizations`                                                                                                                                                                                                                                                                                           |
| `listing`, `download:conditioned`, `download:plain`, `download:signed-mark`                                                          | bucket-files              | `sql-statements-file-listing` and `sql-statements-file-download`: the statements of a member's second listing of a bucket's files and second download of one, from the answer's `X-Sovrium-Db-Queries`                                                                                                                                                                                                                                                                                                                             |
| `live:judged`, `live:remembered` (each also `:key-off`, `:key-cost`)                                                                 | organizations, PostgreSQL | `identity-reads-per-connection`: the reads of the identity tables one open connection adds to a change it carries, once an identity moved and when nothing moved; with and without `auth.organizations`, and the difference                                                                                                                                                                                                                                                                                                        |

**Timed mode** (`--timed`): TTFB p50/p75 over 20 loads per page; click-to-visible and
click-to-settled over 10 runs (navigation, revisit and back/forward at p50 and p75, next page,
an added filter; revisit and back/forward on the crm shape too); own write to
visible; another user's write to visible; read-model failures per 100 runs; the p50/p95
duration of an empty code step (the worker's start-up) on the compiled binary; the p50 of 20
repeat reads of one record and of one page (`raw-read`).

## Budgets: a shrink-only ratchet

`scripts/lib/perf-budgets.ts` budgets only costs that are deterministic and where lower is
better: requests, reads, document loads, planned keys refetched, read batches, reads ahead, SQL
statements (a document's on its warm load only), HTML and props bytes, module preloads. Counts are held exactly; bytes get the next KiB plus one (an id or a
token varies a few bytes between runs). Facts such as "the KPI refreshed" are printed, never
ratcheted: a ratchet on them would forbid the improvement they record. One ceiling per
`shape/scenario/engine/metric`; a ceiling for an engine the run did not measure is not judged.

**After a write, only document loads and batched re-reads are held.** What a page re-reads after
a write depends on when a realtime event lands inside the observation window: two identical runs
gave 2 and 3 requests for the same dialog-form write on PostgreSQL. The reads and SQL of
`own-write`, `two-contexts` and every `write-refresh:*` scenario are therefore reported, not
ratcheted. The write runtime sends ONE batched re-read per answer and recognises
the page's own change events by their mutation id, so `batched-rereads` is held with the
document loads; `requests-after-answer` stays a report.

**`row-burst` holds what no event can move** (2026-11-27): its document loads, `connections-opened`,
`resync-frames` and `sql-statements-writer` (301 on SQLite: three statements per row and one,
the same on three consecutive runs). Its requests and SQL on the reader's side are reported, as
after any write. `row-frames` is never held: fewer frames is a lost change, not a saving, and a
ceiling would bank the loss. The PostgreSQL ceilings: 0 document loads, 0 connections opened, 0 `resync`
frames and 202 writer statements (two per row and two).

**What `row-burst` cannot count: the statements issued on behalf of the connection.** DEC-1675
Amendment 1 point 6 bounds the connection's standing check at one database read per connection
per 250 ms burst, and none while the identity stamp is unchanged. No count of it exists outside
the unit contract (`src/presentation/api/tables/ordered-delivery.test.ts`, a counting fake),
because the server counts statements only inside a request's box
(`src/infrastructure/telemetry/db-query-counter.ts`): a statement issued outside one is counted
nowhere, so there is no server total to subtract the writer's requests from either. The
standing check runs on the connection's delivery chain, which the writer's request publishes
into, so when it reads at all it lands in the writer's box (if it finishes before that answer is
counted) or in none. The per-frame row judging costs no statement by construction: the frame is
cut from the published event in memory (`app-connection-rows.ts`), the grant having been resolved
once at the handshake and re-checked only by the periodic sweep. Counting the standing reads needs
an engine seam that gives each connection's delivery its own box and reports it under
`SOVRIUM_DB_QUERY_HEADER=on`; until it exists the row is not written, rather than written as a
figure the instrument cannot see.

**The read-ahead, as built.** A grid reads its next page once its pager is in view, and again after each turn while the pager stays in view. The portal's grid is drawn below the fold and mounts as it comes into view; `load`'s scroll brings it and its pager into view, so `load` counts its mount read among the page's own reads and its read ahead in `read-ahead-reads-after-load` (1). `filter-page:read-ahead` counts the grid and its pager coming into view (the mount's read and the next page read ahead); `filter-page` then counts the turn, which reads nothing for the page it shows and reads the page after it ahead. Turning without first bringing the pager into view (the scenario before 2026-11-26) counted the turn's own read and the read-ahead together, two reads for one turn.

| Verdict line  | Meaning                                                | Fix                                                                                                                        |
| ------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `over`        | a cost grew past its ceiling                           | the regression; find what added the request, statement or bytes                                                            |
| `unbudgeted`  | a budgeted metric with no ceiling yet (a new scenario) | `bun run perf:budgets --update-baseline` admits it at its measured value; review the diff                                  |
| `unmeasured`  | a budgeted metric recorded no value                    | a broken instrument (often the SQL header missing)                                                                         |
| `lowerable`   | a value came in under its ceiling                      | `bun run perf:budgets --update-baseline` lowers it; commit the lower ceiling with the change that earned it                |
| `must return` | a ceiling raised by hand is still above its target     | none until the named change lands; that wave's close banks its counts, then runs `bun run perf:budgets --require-returned` |

`--update-baseline` lowers, admits, and drops a ceiling whose metric is no longer budgeted; it
**never raises** a ceiling. Raising one is a hand edit by the toolchain owner, reviewed like any
baseline edit, and only in two cases: the instrument was wrong, or the product owner ruled a
cost accepted until a named later change removes it. The raised ceiling carries a
`mustReturn` entry in the baseline (the target it comes back to, the day, the reason, the change
that removes the cost). Every verdict prints the open entries; `--update-baseline` closes one
once its ceiling is back at its target; `bun run perf:budgets --require-returned` fails while
any is open, and is the check of the wave that removes the cost, not of an earlier one. An
implementer lane never edits the baseline: it reports the overrun.

**The open entries are in the baseline, not on this page**: `mustReturn` in
`scripts/baselines/perf-budgets.json` names each ceiling, the target it comes back to and the reason,
and `bun run perf:budgets --require-returned` reports them. A byte ceiling is the measured value
rounded up to the next whole KiB. One set by hand is lowered by hand, in the baseline and in the unit
test's acceptance values: `--update-baseline`'s byte rule keeps one KiB more than a hand-set ceiling.

**The acceptance of the page data plan is held by the baseline and by a unit test**
(`scripts/lib/perf-budgets.test.ts`, which fails if one of its ceilings is ever above its
value): warm document statements at most 20 on `portal-islands/load`, 19 on
`crm-readmodel/dashboard-load` and 10 on `crm-readmodel/pipeline-load`, with a decoded HTML ceiling on
each. No page sends an `/api` request for its own data after load.

**A new shape's ceilings are admitted by hand** at the values measured on both engines, without
lowering any other. A value that differs between two consecutive runs is never banked.

**The pages carried whole, held at no request after load.** `crm-readmodel` measures four pages last,
on 120 orders seeded from a seed of their own so no earlier page's figure moves: `board-load` (a board
grouped by stage), `view-list-load` (a list bound to a view), `sparkline-load` (a KPI with a sparkline)
and `system-figures-load` (two KPIs over `/api/tables/orders/records`). Their ceilings are 0
`api-requests-after-load`, 0 `planned-keys-refetched` and 1 warm document
statement each. The board's and the figures' islands
are not drawn by the server (`drawn-islands` 0): that they draw their cards and figures from the
data block is `APP-PAGES-DATA-PLAN-012` and `-014`'s to assert, not the rig's.

## Timings are never compared across runs

The same reason as `scripts/harness/load-statistics.ts`: two runs differ in machine load,
thermal state and what else the runner did, so a timing baseline across runs is invalid. The
summary prints every TTFB beside the `control` shape of the **same** run (`3.0× control`).
Clock budgets are read that way, report-only.

## The reference machine

DEC-1791 states both figures for one server of 2 vCPU and 4 GB **with its database on the same
machine**, and reads a clock only there. `--reference-machine` makes a run that size
(`specs/fixtures/reference-machine.ts`, `reference-exec.ts`):

- **One container holds PostgreSQL and every server the specs boot**: PostgreSQL is its main
  process; each server is started inside it by `docker exec` through a stand-in that relays its
  output and its signals, so the two share one cgroup. Limits: `--cpus 2`, a cpuset of exactly two
  cores (never more than two threads at once, as on a 2 vCPU box, rather than a quota spread over
  every core), `--memory 4g`, swap off.
- **The browser and the load generator stay outside**: the whole Playwright run is pinned by
  `taskset` to the other cores, so it never takes the measured ones.
- **Read back, or refused.** `perf:check` refuses the flag before the lock and the build (exit 2)
  off Linux, under Docker Desktop, without cgroup v2 or `taskset`, or with fewer than 4 CPUs.
  Global setup then reads the limits back (`docker inspect`, and `cpu.max`, `memory.max`,
  `memory.swap.max`, `cpuset.cpus.effective` inside the container) and stops the run on any
  mismatch: no spec runs, so no row is ever labelled with a confinement that did not take.
- **Every row names its machine**: `machine: reference-2vcpu-4gb` or `host`. A run whose rows
  name the other machine is a broken measurement, and the summary says which one it was.
- **PostgreSQL as an operator runs it**: stock settings, fsync and synchronous commit on. The
  harness's own list (`E2E_POSTGRES_SETTINGS`, durability off) flatters every write and is not
  used; only `max_connections` is raised, for the harness's per-test databases.

What it does **not** model:

| Real 2 vCPU / 4 GB server                          | The confinement                                                                 |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| a cloud vCPU (often one hyperthread, maybe stolen) | two whole cores of the host's CPU model, no steal: per core, likely faster      |
| ~3.6 GiB left after its kernel and agents          | 4 GiB for the two processes alone, page cache included: a little generous       |
| a disk of its own, often network block storage     | the host's disk, shared with the rest of the run: write latency differs         |
| clients over a network (tens of ms away)           | clients on the loopback: the network's share of a figure is absent              |
| its kernel, its TCP stack, its file cache          | the host's, shared with the browser: what the kernel does for both is not split |

So a figure from it is the engine's figure at that size, not a hosting provider's; the provider's
own box (below) is the check of the last two rows.

**macOS cannot run it, and the flag says so.** Docker runs inside a Linux VM there, shared by every
worktree's containers. A server confined in it would answer the browser through the VM's port
forwarder, whose guest half runs on the two CPUs being measured, and would
reach the specs' files through virtiofs. Moving every server out of the host is not a
confinement; it is a different machine with a proxy in front.

**On a Linux host** (native Docker Engine, cgroup v2, util-linux, at least 4 CPUs, 8 or more
recommended so the browsers have room), from
a fresh clone:

```bash
bun install --frozen-lockfile && bunx playwright install --with-deps chromium
docker pull pgvector/pgvector:pg16
bun run perf:check --counts --shape crm-readmodel --dialects sqlite,postgres --reference-machine --wait
# then the timed commands of a quiet window, each with --reference-machine
```

The counts must equal the host's: a count does not depend on the machine. A Linux VM on macOS
(a dedicated one with 6 CPUs or more, never the one Docker uses) is such a host for this
purpose, with the first two rows of the table above.

**CI** (`.github/workflows/performance.yml`): it starts PostgreSQL in a container on the same machine
with no limit, and the servers on the machine itself. It does not make the reference run: that needs the
flag on its `perf:check` line, and nobody has tried it on a 4-core hosted machine.

## Commands

```bash
bun run perf:check --counts --wait                           # every shape, SQLite, binary, budgets held
bun run perf:check --counts --shape portal-islands --wait    # the shape a change touched
bun run perf:check --counts --dialects sqlite,postgres --wait
bun run perf:check --timed --dialects sqlite,postgres --wait # report-only
bun run perf:check --counts --source --shape control --wait  # iterating: labelled source
bun run perf:check --timed --reference-machine --wait        # Linux only: server + PostgreSQL in 2 CPUs / 4 GiB
bun run perf:budgets                                         # the verdict over perf-results/perf-report.json
bun run perf:budgets --update-baseline                       # lower and admit, never raise
```

A lane runs counts mode on the shape it touched. The run takes the machine lock, so in a lane
it queues behind the router's heavy gates.

## Not covered yet

- **Code-step start-up** is read from the step's own `durationMs` (an empty step), which includes
  the bridge round trip, not only the worker spawn.
- **The statements a live connection costs** (its standing check, DEC-1675 Amendment 1 point
  6): no counter attributes a statement to a connection, or counts one outside a request; see
  `row-burst` above.
- **Planned keys refetched** is table-granular: the server drawing one KPI over `deals` makes
  every browser read of `deals` count.
- **Server-Timing** is not read yet. The header exists on signed-in page answers
  (`src/infrastructure/server/middleware/server-timing-header.ts`); reading it would let the
  harness split TTFB into phases, and into the head phase and the sections.
- **Plan depth** is not measured. The page data plan exists; its depth is not
  exposed to the harness yet, so warm document statements stand in for it.
- The `write-refresh` kinds covered are the dialog form, a scripted `fetch` action, another
  user's write and a grid edit, delete and create; the record form on a detail page, file upload, import and picker create are not covered yet.

## A value over its ceiling names its requests

Every interaction a spec records with `recordInteraction` (a navigation, a revisit, a Back) also
appends its request list to `perf-results/perf-requests.jsonl`: each request the counts counted,
the page partials the navigation fetched (kind `page, uncounted`: no count includes them), the
connections the page opened meanwhile, in the browser's order with their times from the start of
the stretch, and the scenario's notes. When a counts run ends with a value over its ceiling,
`perf:check` prints that list under the verdict, so an intermittent count is named request by
request in the run that produced it; a re-run would only show the usual figure.

A return to a page (`revisit`, `back-forward`) notes `revisit:`, the `data-revisit` mark the
engine left on the main region (`islands/navigation/spa-nav-revisit.ts`): `unchanged` (the page
shown from memory stayed), `swapped` (the page read again was drawn in its place, and its islands
read once more), `kept` or `pending`. The list decides nothing and is read by no verdict.

## Troubleshooting

| Symptom                                              | Cause                                                                                 | Fix                                                                                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `Another heavy gate holds the machine-wide lock`     | a quality run or a sweep is running                                                   | re-run with `--wait`                                                                                                               |
| `the compiled binary could not be built`             | `build:binary:ensure` failed                                                          | run `bun run build:binary` and read its error                                                                                      |
| `SOVRIUM_E2E_BINARY names a stale binary`            | `src/` changed after the build                                                        | `bun run build:binary`; the harness's ensure step normally does this                                                               |
| `no row for shape X on postgres`                     | the spec failed before measuring                                                      | read the Playwright output above the summary                                                                                       |
| many `unmeasured` SQL rows                           | the server ran without `SOVRIUM_DB_QUERY_HEADER=on`                                   | a fixture change dropped the env; the specs set it                                                                                 |
| `git did not name HEAD in time`, commit `unknown`    | git was busy (a gc, a repack) when the run started                                    | nothing: the verdict stands; re-run only to cite the report by commit                                                              |
| a `revisit` or `back-forward` row reads double       | the page shown from memory read, then the page read again was swapped in and read too | read the `requests of …` lines under the verdict: two pairs of reads and `revisit: swapped`; a product behaviour, not the scenario |
| `./sovrium` left at the repository root after a run  | the binary the harness built                                                          | expected; a later `cli/commands` sweep may need it removed                                                                         |
| exit 3, `MACHINE NOT QUIET`                          | a timed load run found the one-minute load above `--load-max` before or during it     | run it when no lane or gate runs; a figure taken above the gate is not a result                                                    |
| `terminating connection due to idle-session timeout` | (before 2026-12-11) the harness's admin pool idled past the container's 30 s cut      | fixed: that pool opens with `idle_session_timeout=0` and logs a connection closed anyway                                           |
