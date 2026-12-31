# Measuring Work Outside a Request: Statement Counts and Gauges for Runs, Waiters and Workers

> **Status: built.** §5 is the `automation-fanout` perf scenario.
>
> **Rules**: `DL6.4` in `.claude/rules/data-loading.md` (run bookkeeping), `L5` in `CLAUDE.md`
> (gate counts, report clocks). **Decision**: [ADR-073](../decisions/073-performance-architecture.md)
> D9 ("before automations are changed, statement counts outside a request with run, waiter and
> worker gauges"). **Review**: the `DL6.4` row of `performance-checklist.md` beside this file.

---

## Table of Contents

1. [Why](#why)
2. [What exists today](#what-exists-today)
3. [What the automation work could not see](#what-the-automation-work-could-not-see-before-2026-12-09)
4. [The instruments, as built](#the-instruments-as-built)
5. [What the perf rig asserts](#what-the-perf-rig-asserts)
6. [What stays off by default](#what-stays-off-by-default)
7. [The metric page delta](#the-metric-page-delta)
8. [Rows stepped on SQLite: not an instrument](#rows-stepped-on-sqlite-not-an-instrument)
9. [Enforcement](#enforcement)
10. [Common pitfalls](#common-pitfalls)

---

## Why

A change to what an automation run costs, or to when it runs, needs a count taken before it lands,
or its gain is a claim. The request-scoped seam cannot give it: a
run started by a record event, a cron tick or a resumed delay has no response to carry a header,
and the statements the engine issues between an event and its runs are charged to no one.

Two facts measured on a real workload set the design:

- **Half the record runs were `skipped` rows**: their condition did not pass, yet each paid the run's bookkeeping. So a skipped run's statements must be countable apart from a completed
  run's.
- **One event's automations run one after the other**: the span of one event's runs reached
  4.5 s at p90 with 2 or 3 automations, and no event ever overlapped. The rig needs a count that tells serial from overlapped: how many runs are active at once.

Counts, never clocks: a statement count, a run count by status, a peak of runs active at once
and a gauge read after a drain are the same on any machine. Durations stay reported.

## What exists today

| Seam                                        | What it gives                                                                                                                                                                                                                                                                          | Where                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Counter box (`AsyncLocalStorage`)           | statements, rows, transactions, catalog lookups and database time of one box                                                                                                                                                                                                           | `src/infrastructure/telemetry/db-query-counter.ts`                                   |
| `X-Sovrium-Db-Queries`, `-Rows` headers     | a request's statements and rows, env-gated                                                                                                                                                                                                                                             | `src/infrastructure/server/middleware/db-query-count-header.ts`                      |
| `db.query.per_request`                      | histogram of statements per request                                                                                                                                                                                                                                                    | `src/infrastructure/telemetry/metrics.ts`                                            |
| `withDbCostBox`                             | one automation run's box, NESTED in the current one: what the run counts reaches every box around it, and two runs side by side never count each other's statements                                                                                                                    | `db-query-counter.ts`                                                                |
| `settleRunBox`                              | closes a run's books: its whole count is charged to the box around it (`chargedToRuns`), and its own part leaves out the runs nested in it                                                                                                                                             | `db-query-counter.ts`                                                                |
| `withFreshDbCostBox`                        | a box of its OWN for work the server finishes after its answer (a record event's dispatch, a cron tick), handing its end callback the unit's statements outside its runs                                                                                                               | `db-query-counter.ts`, `background-runs.ts`, `register-cron-automations.ts`          |
| `traceAutomationRun`                        | per run, from its settled box: span attributes `db.query.count`, `db.transaction.count`, `db.catalog_probe.count`; histograms `automation.run.db.statements`, `.transactions`, `.catalog_probes`, `.rows` `{automation}`; counters `automation.runs.db.statements`, `.rows` `{status}` | `src/infrastructure/telemetry/automation-run-trace.ts`, `automation-work-metrics.ts` |
| `automation.run.count{automation,status}`   | runs ended, by terminal status; `automation.run.duration{automation}`                                                                                                                                                                                                                  | `metrics.ts`                                                                         |
| `automation.ticks.skipped{automation}`      | cron ticks let pass because their claim could not be recorded                                                                                                                                                                                                                          | `metrics.ts`                                                                         |
| Runtime figures, read at each scrape        | memory, heap, CPU, GC, event-loop delay, `db.statement.abandoned`, `db.statement.timeouts`, `http.admission.active`, `.queued{class}`, `.refused{class}`, `db.sqlite.readers.active`, `.limit`, `.set_aside`                                                                           | `src/infrastructure/telemetry/runtime-metrics.ts`                                    |
| Work outside a request, read at each scrape | `background.work.*{kind}`, `automation.runs.active`, `.queued`, `.active.peak` and their `by_name` series, `automation.background.in_flight`, `db.write.waiting`, `db.sqlite.gate.waiting` and its peak, `automation.code_step.workers` and its peak (§4)                              | `src/infrastructure/telemetry/automation-work-metrics.ts`                            |

The exposition is `/api/metrics` behind `SOVRIUM_METRICS_TOKEN`, or the OTLP push; with both off
nothing samples the runtime figures (`metrics-exposition-live.ts`). The perf rig already scrapes
it (`specs/perf/_load-measure.ts`, `readServerCounters`), so a figure added to the registry is
readable by a scenario with no new seam.

## What the automation work could not see (before 2026-12-09)

- **G1. The dispatch's statements.** Between a record event and its runs the engine reads the
  operational pauses, hydrates the record's relations for the condition, judges each automation
  and resolves its definition id (`trigger-record-event.ts`, `dispatch-automation-trigger.ts`).
  That work runs in a tracked background fiber forked inside the request
  (`tracked-background.ts`, `background-runs.ts`), so it counts into the REQUEST's box after the
  header was written: nobody reads it. A cron tick's claim counts into the tick's own box, and
  only the run's delta is recorded. W1-8's memoised definition lookup lives here.
- **G2. Statements by terminal status.** The run histograms carry `{automation}` only. A
  `skipped` run's bookkeeping is averaged with a completed run's.
- **G3. Rows per run.** The run delta reads statements, transactions and catalog lookups; the
  box's rows are not in the snapshot, so a run that reads a whole table looks like one that reads
  a row.
- **G4. Runs active and queued.** `AutomationScheduler.waiting(name)` exists and nothing records
  it; the number of runs holding a slot is not kept at all. No peak exists, so a serial
  fan-out and an overlapped one look the same.
- **G5. Write waiters.** On PostgreSQL a write waits for its server's presence word
  (`server-presence-writes.ts`, `state.waiting`); on SQLite every statement waits at the
  connection gate while a transaction holds the connection (`sqlite-serialized-client.ts`,
  `makeSqliteConnectionGate`). Neither is exposed.
- **G6. Workers.** One Bun Worker per code step (ADR-050, `code-step-session.ts`) with no
  process-wide count; the SQLite readers are counted on the reader branch only.

## The instruments, as built

Built in the order below, each with its unit test (`automation-work-metrics.test.ts`,
`db-query-counter.test.ts`) and its row on the metric page (§7). Every instrument follows the conventions of `metrics.ts`: a dotted name, a `unit`
attribute, bounded config-derived labels only (an automation name, a status, a kind), never a run
id, a record id or a payload. Gauges are recorded at scrape time by `recordRuntimeFigures` from
in-memory integers, exactly as the admission gauges are. One commit per step, each with its unit
test and its manual delta (§7).

### Step 1: a box of its own for background work, and what the dispatch costs (G1)

1. `withFreshDbCostBox(effect, ended)` (`db-query-counter.ts`) runs the unit in a new box, even
   inside a request (a request's box is read when its answer is written), and hands `ended` the
   unit's statements and transactions outside its runs, however it ends. Every box carries
   `chargedToRuns` and a `parent`.
2. The `AutomationFiberBridge` port's `trackBackground(kind, program)` (`background-runs.ts`) runs
   every tracked background unit that way; `kind` is one of `BACKGROUND_WORK_KINDS`
   (`src/application/ports/services/automation-fiber-bridge.ts`, a closed list, no free text). A
   cron tick takes a fresh box too, kind `cron-tick` (`register-cron-automations.ts`).
3. Each run counts in a box of its own nested in the unit's (`withDbCostBox`, called by
   `traceAutomationRun`): its statements still reach the unit's box, and at its end `settleRunBox`
   charges them to the unit's `chargedToRuns`, so the unit's own count leaves them out. A run
   nested in a run (a synchronous call) is charged once, to the run around it.
4. At the end of the unit, `recordBackgroundWork(kind, cost)` records:

| Instrument                        | Kind      | Unit            | Labels   | Value                                       |
| --------------------------------- | --------- | --------------- | -------- | ------------------------------------------- |
| `background.work.count`           | counter   | `{unit}`        | `{kind}` | 1 per unit of background work ended         |
| `background.work.db.statements`   | histogram | `{statement}`   | `{kind}` | statements of the unit NOT charged to a run |
| `background.work.db.transactions` | histogram | `{transaction}` | `{kind}` | transactions of the unit outside its runs   |

On a record event, `background.work.db.statements{kind="record-event"}` is the dispatch cost
W1-8 shrinks: per event, not per run.

### Step 2: run cost by status, and rows (G2, G3)

1. A run's settled box carries its `rows` (no subtraction: the box is the run's alone).
2. `automation-work-metrics.ts` adds, beside the per-automation histograms (whose labels stay as they are):

| Instrument                      | Kind      | Unit          | Labels         | Value                                  |
| ------------------------------- | --------- | ------------- | -------------- | -------------------------------------- |
| `automation.run.db.rows`        | histogram | `{row}`       | `{automation}` | rows the run's raw reads returned      |
| `automation.runs.db.statements` | counter   | `{statement}` | `{status}`     | statements of runs ended with `status` |
| `automation.runs.db.rows`       | counter   | `{row}`       | `{status}`     | rows of runs ended with `status`       |

A status-only counter keeps the series count at the number of statuses (about ten), where a
status label on the per-automation histograms would multiply every bucket by it. Statements per
skipped run is `automation_runs_db_statements_total{status="skipped"}` over
`automation_run_count_total{status="skipped"}` summed across automations.

### Step 3: runs active and queued, with a peak (G4)

1. The `AutomationScheduler` port gains `figures(): Effect<SchedulerFigures>`: per automation
   name, `active` (runs holding a slot) and `queued` (runs waiting for one), kept as integers by
   `admit` and its release in `automation-scheduler-live.ts`, plus `activePeak`, the highest
   process-wide `active` since the process started. Every run passes `admit` (the default limit
   is 5), so nothing escapes it.
2. `background-runs.ts` already answers `countBackgroundRuns()`.
3. `recordRuntimeFigures` records, from those figures:

| Instrument                        | Kind  | Unit     | Labels         | Value                                                     |
| --------------------------------- | ----- | -------- | -------------- | --------------------------------------------------------- |
| `automation.runs.active`          | gauge | `{run}`  | none           | runs holding a slot now, process-wide                     |
| `automation.runs.queued`          | gauge | `{run}`  | none           | runs waiting for a slot now, process-wide                 |
| `automation.runs.active.peak`     | gauge | `{run}`  | none           | the most runs ever active at once since the process began |
| `automation.runs.active.by_name`  | gauge | `{run}`  | `{automation}` | runs of one automation holding a slot now                 |
| `automation.runs.queued.by_name`  | gauge | `{run}`  | `{automation}` | runs of one automation waiting now                        |
| `automation.background.in_flight` | gauge | `{unit}` | none           | tracked background units running now                      |

A per-name series is written for every automation that has been admitted since the process
began, zero included, so a series that went to zero reads zero rather than its last value. The
set is bounded by the config's automations. Runs held by flood protection, parked on a delay or
waiting for an approval are rows, not fibers, and are not in these gauges: their counts stay
the run-history reads.

### Step 4: write waiters and workers (G5, G6)

| Instrument                          | Kind  | Unit          | Source                                                                                                                               |
| ----------------------------------- | ----- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `db.write.waiting`                  | gauge | `{write}`     | PostgreSQL: `state.waiting` of the server's presence run, writes waiting for its word (`server-presence-state.ts`); absent on SQLite |
| `db.sqlite.gate.waiting`            | gauge | `{statement}` | SQLite: the connection gate's waiters (`makeSqliteConnectionGate` gains `waiting()`); absent on PostgreSQL                           |
| `db.sqlite.gate.waiting.peak`       | gauge | `{statement}` | SQLite: the most waiters at once since the process began                                                                             |
| `automation.code_step.workers`      | gauge | `{worker}`    | live code-step workers: incremented when `code-step-session.ts` starts one, decremented in its release                               |
| `automation.code_step.workers.peak` | gauge | `{worker}`    | the most at once since the process began                                                                                             |

Built after the SQLite readers merged: the readers take reads off the gate, so what
`db.sqlite.gate.waiting` counts is writes and transactions.

## What the perf rig asserts

Built as the opt-in held shape `automation-fanout` (`specs/perf/automation-fanout.perf.ts`, run
with `bun run perf:check --counts --shape automation-fanout --dialects sqlite,postgres --wait`;
the release preflight's `perf-counts` stage runs it on both engines). Its own server per engine,
so every peak is the scenario's.

- **Setup**: `orders`, watched on create and update by k = 3 record automations in this order:
  `screen-urgent` (its first step stops it on four orders in five: `skipped`), `log-order` (writes
  one row of `fanout_log`) and `hold-order` (waits one second, so runs overlap).
- **Batch first**, on the fresh server: one batch create of 10 orders. `runs-active-peak` must be
  at least 2: a batch's records overlap (W1-7).
- **Fan-out**: 50 creates then 50 updates of the same orders, N = 100 writes, each its own
  request, ten at a time; the drain waits for every run to end and `automation.runs.active`,
  `.queued` and `automation.background.in_flight` to read 0, bounded by the load timeout.
- **Asserted** (the scenario fails): every gauge of rest back to 0 (`automation_runs_active`,
  `_queued`, `automation_background_in_flight`, `db_write_waiting`, `db_sqlite_gate_waiting`,
  `automation_code_step_workers`); runs by status exactly N × k with the skipped count the screen
  gives; one log row per write; each order's create logged before its update (per-record order,
  read from the log's ids, never a clock).
- **Held in `perf-budgets.json`** (per 100, so an average is an exact integer): dispatch
  statements per 100 record events (`background.work.db.statements{kind="record-event"}` sum over
  its count), 200 on both engines.
- **Reported, never gated**: statements per 100 runs ended `success` and `skipped` (the
  bookkeeping bar ruled at 4 a run: SQLite reads 580 and 400 on every run; PostgreSQL moved
  between identical runs, 557 and 558, 441 and 443, so no ceiling can hold it yet), definition
  reads per 100 runs (PostgreSQL's own count, the only engine that has one: 100 to 102), the drain
  time, the load average.

Not built: the same counts in `load-writes`, and a cron variant (one automation on a one-second
tick, two servers on PostgreSQL: one run per tick, the claim's statements per tick,
`kind="cron-tick"`); both are the next toolchain items of this page.

## What stays off by default

- **Exposure**: every instrument here reaches the registry, which only `/api/metrics`
  (`SOVRIUM_METRICS_TOKEN`) and the OTLP push read; both are off by default. The gauges are
  recorded at scrape time, so with both off nothing reads the scheduler, the gate or the presence
  state.
- **Counting**: always on, as the run histograms are today. The box is one object per unit of
  background work; the scheduler, gate and worker figures are integers changed where the work
  already passes. No timer, no sampling loop, no new env var.
- **Not built**: a per-run log line, a header on background work (there is no answer to carry
  it), a status label on the per-automation histograms (§4 step 2 says why).

## The metric page delta

`src/docs/operations/metrics-scraping.md` (prose owned by `product-specs-architect`; the rows ship
in the commit that adds each series, `CLAUDE.md` D1). Draft rows for the "server's own health"
table, in its voice:

| Series                            | What it is                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| `automation_runs_active`          | Automation runs working now                                                         |
| `automation_runs_queued`          | Automation runs waiting for a free place under their concurrency limit              |
| `automation_runs_active_peak`     | The most runs working at once since the server started                              |
| `automation_background_in_flight` | Work the server is finishing after its answer, such as a record event's automations |
| `db_write_waiting`                | PostgreSQL: writes waiting until the other servers have heard this one              |
| `db_sqlite_gate_waiting`          | SQLite: statements waiting for the database while a write holds it                  |
| `automation_code_step_workers`    | Code steps running now, each on its own worker                                      |

And one sentence under "Reading the counters": statements and rows of work the server does after
its answer are in `background_work_db_statements` by kind, and those of automation runs by
terminal status in `automation_runs_db_statements_total`. The `kind` label joins the list of
bounded labels.

## Rows stepped on SQLite: not an instrument

The criteria work owed an instrument for a grouped read's cost on SQLite: a statement count
cannot tell a `GROUP BY` over the base table from one that materialises a view first. Probed on
2026-12-09 with Bun 1.4.5 (SQLite 3.54.0):

- **`sqlite3_stmt_status` (rows stepped, full-scan steps, VM steps) is not reachable.** `bun:sqlite`
  exposes no statement status call; the `sqlite_stmt` virtual table is not compiled in (`no such
table`); `ENABLE_STMT_SCANSTATUS` is compiled in, but its C call is not exposed either. Reaching
  it would mean FFI into Bun's private statement handle: not a seam a gate can stand on.
- **`EXPLAIN QUERY PLAN` sees it, but needs a database.** On 100,000 rows, grouping a view with a
  rollup plans `MATERIALIZE` of the rollup, a `SCAN` of every row and an automatic index; the same
  grouping on the base table plans one `SCAN` (118 against 47 bytecode operations). `SQL Read
Shape` compiles with no database, and building one per template to read plans would make the
  census slow and the plan depend on the data.
- **Decision: the shape is the instrument.** A grouped read that names its table's view is what
  costs the materialisation, and `SQL Read Shape` reads that statically: its `crud-group` source
  (2026-12-09) counts the groupings still on their own view (82 per dialect), and SC6.2 flips when
  that count is 0 with the declaration deleted. The cost itself stays a `perf:check` clock,
  reported. On PostgreSQL, `EXPLAIN (ANALYZE, BUFFERS)` in a timed run is the manual diagnosis.

## Enforcement

- Each step's unit test holds its instrument (a fresh box inside a request counts
  apart from it; a skipped run's statements reach the `skipped` counter; a gauge returns to 0
  after a release). The `automation-fanout` counts are in `perf-budgets.json`, gated by
  `bun run perf:check` (opt-in: the release preflight's `perf-counts` stage names it). A new instrument without its row on the metric page is a `CLAUDE.md` D1
  miss, read at review.
- **Not enforced**: that a new background caller passes a `kind` from the closed list is held by
  the type of the list, not by a gate.

## Common pitfalls

- **Reusing the request's box for background work.** `withDbCostBox` keeps the current box by
  design (a run inside a request is the request's work). A unit that outlives the answer needs a
  fresh one, or its statements land in a box nobody reads again.
- **Counting a run twice.** The dispatch counter is the unit's statements minus what its runs
  claimed; without `chargedToRuns` every run's statements appear twice.
- **A gauge that remembers.** An Effect gauge keeps its last value: write every known series at
  each recording, zero included, or a finished automation reads as still running.
- **A peak read as a clock.** The peak is a count of runs at once. It says whether runs
  overlapped, not how long they took.
- **Labels from data.** A run id, a record id or a trigger payload as a label makes the series
  unbounded and leaks data. Only names from the config, statuses and kinds from a closed list.
