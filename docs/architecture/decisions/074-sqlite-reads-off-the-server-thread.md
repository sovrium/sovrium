# ADR 074: SQLite Reads Off the Server's Thread

**Status**: Proposed. D2 is amended by [A1](#amendment-a1-2026-12-09--a-running-sqlite-read-cannot-be-stopped), D6 by [A2](#amendment-a2-2026-12-09--a-read-of-several-statements-runs-on-one-reader).
**Date**: 2026-12-08
**Decision Makers**: Architecture Review
**Related**: [ADR-073](./073-performance-architecture.md) D3 (refuse and recover; this record completes its cancellation on SQLite) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) (the off-the-loop precedent: one Bun Worker per code step) · [ADR-053](./053-database-as-a-scoped-layer-carrying-its-dialect.md) (the database as a scoped layer carrying its dialect) · [ADR-070](./070-read-set-cache-and-identity-stamp.md) (the cache's `PRAGMA data_version` probe) · `.claude/rules/server-capacity.md` (`SC3.1`, `SC5.1`)

> **How paths are written here.** A path starting with `src/` or `scripts/` exists today. A path
> written without that prefix is planned and does not exist until the code lane lands.

---

## Context

SQLite is the zero-configuration default. `bun:sqlite` runs a statement synchronously, on the
thread that asks for it, and exposes no interrupt. On one connection held by the server's own
thread, a statement would therefore hold everything else the process does until it returns: a grouped
view or a large batch would be the wait of every reader, and no timer could end it.

ADR-073 D3 decides admission, cancellation, single-flight and a default statement timeout. On
PostgreSQL they stop work. On SQLite the W0-2 cancellation and the W0-4 statement timeout drop a
statement still queued, and their specs assert that case; admission (W0-1) bounds the queue. This
record decides where a SQLite read runs, so that a long one costs its own reader only.

## Decision

### D1 — Reads run on read-only connections in workers; writes stay where they are

SQLite runs in WAL mode (it already does). The engine opens a small pool of **read-only
connections, each in its own Bun Worker**, and sends every read statement that runs outside a
write transaction to one of them. Writes, write transactions, DDL, migrations and the reads made
inside a write transaction stay on today's single connection on the server's thread, with
today's gate and order. WAL lets readers read a committed snapshot while the writer writes. A
read that needs one snapshot across several statements is not a write transaction: it goes to
one reader as one batch (D6, amendment A2).

### D2 — A running read is not stopped; its reader is set aside (as amended by A1)

> **As first written (superseded):** "A read whose request is gone, or whose deadline passes, is
> stopped by terminating its worker (`worker.terminate()`), which a synchronous statement cannot
> prevent." This is false: termination waits for the statement to return (A1).

`bun:sqlite` offers no way to stop a statement once it runs, from any thread, and terminating
the worker it runs on does not stop it either. So a running SQLite read **runs to its end**. What
the engine bounds instead is what that read holds:

- **Its answer does not wait for it.** A read whose deadline passes is answered at the deadline
  (`504`, the deadline envelope); a read whose reader left is answered nothing.
- **Its reader is set aside and replaced.** The pool takes the reader out of its count, starts a
  fresh one for the next read, and calls `worker.terminate()` on the old one at once, so it
  closes the moment the statement returns and never sends its rows back.
- **Set-aside readers are capped at the pool's `limit`.** Past the cap a further abandoned read
  keeps its reader, and new reads wait at admission, which answers busy (ADR-073 D3). When a
  set-aside reader closes, the oldest read so held takes the freed slot and its reader is
  replaced (built 2026-12-09); until then it runs on. So at most twice the pool's threads exist, and a storm of abandoned reads ends
  in `503`, never in unbounded threads.
- **It is counted.** `db.statement.abandoned` counts it until the statement returns.

A write is never stopped and never set aside (ADR-073 D3: a started write is never cancelled).
This leaves `SC3.1` and `SC5.1` true on SQLite for a queued statement only; for a running read
they hold the answer and the reader, not the statement.

### D3 — The pool is sized by the engine, overridable by env var

The worker count is an engine default derived from the machine's cores, with an operator env var
override (never a config key, ADR-069). The admission queue of ADR-073 D3 sits in front of it.
Memory per worker is measured before the default is fixed.

### D4 — Read-your-own-write holds

A reader who just wrote must read her write. A read on a worker sees the last committed snapshot;
the write path already commits before it answers, so a read issued after the answer sees it. A
read issued inside a write transaction stays on the writer's connection (D1). The cache probe of
ADR-070 (`PRAGMA data_version`) runs where it runs today until the code lane shows it can move;
that move is a change to the cache and needs the cache owner's review.

### D5 — Identical answers on both engines stay the specification

Nothing in a read's SQL changes; only where it runs. The parity specs of ADR-073 D4 and the
`perf:check` counts must be identical before and after on SQLite; the statement counter counts
worker statements the same way.

### D6 — A read of several statements on one snapshot is one batch on one reader (A2)

A read that must see one snapshot across several statements is declared by its own primitive,
`readInOneSnapshot` (planned, beside `withTransaction` in `src/infrastructure/database/`), which
takes the statements already built and answers their rows in order. On SQLite with readers the
batch is one message to one reader, which runs `BEGIN DEFERRED`, each statement, then `ROLLBACK`;
it is watched, set aside and counted as one read (D2). `withTransaction` is for writes; a read
never opens one. Full terms, evidence and the build: [Amendment A2](#amendment-a2-2026-12-09--a-read-of-several-statements-runs-on-one-reader).

## Options weighed

| Option                                                           | Cheap reads beside a heavy one                              | Cancels a running read           | Cost                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------- | ------------------------------------------------- |
| **Read workers on read-only WAL connections (chosen)**           | own time                                                    | no (A1); its reader is set aside | a worker pool, message passing, memory per worker |
| One worker running every statement, writes included              | still serialised behind the heavy one                       | only by losing the writer        | moves the stall, does not remove it               |
| Status quo with admission and a queue deadline only (ADR-073 D3) | duration of the longest blocker                             | queued statements only           | none; the measured stalls remain                  |
| Yield between queued statements (drain in steps)                 | better under a backlog, unchanged behind one long statement | no                               | small; worth taking anyway, inside W0-2           |

## Measurement

**Held today by the criteria, not by the perf rig.** The story
`US-INFRASTRUCTURE-SERVER-CAPACITY-SQLITE-READERS` (`specs/infrastructure/server-capacity/`)
asserts what this record promises: cheap reads answered beside a heavy one (`-001`, and `-011`
for a grouping of several levels, D6), an abandoned or overdue read answered and its reader
set aside (`-002`, `-009`), each on SQLite. `perf:check` holds the counts (D5): identical
before and after.

**In the rig.** The concurrency scenarios S1 (one heavy read beside cheap readers) and S2
(arrivals in one second), at 10 and 50 readers, on SQLite at 10,000 and 100,000 rows, and the
cancellation scenario belong to ADR-073 D9, not to this record's build. The cancellation
scenario asserts on SQLite the reader, not the statement: after an abandon the pool has a free
reader at once, and `db.statement.abandoned` reads one until the statement returns and zero
after. Clocks are reported against the promise, never gated.

## Consequences

- **Positive.** A cheap read on SQLite costs its own time beside a heavy one; the instance keeps
  answering while a grouped view computes; an abandoned or overdue read gives its reader back
  (D2 as amended).
- **Negative.** More memory (one connection and one worker per read slot, up to twice that while
  readers are set aside); message passing per read; a second code path for SQLite reads that
  every read must take, held by the parity specs. An abandoned SQLite read uses a core
  until it ends.
- **Unchanged.** PostgreSQL; the write path; the cache's trust model.

## Amendment A1 (2026-12-09) — a running SQLite read cannot be stopped

### What was measured

All on Bun 1.4.5, on a laptop under load, so the figures below are ratios or orders of magnitude,
never budgets.

| Probe                                                                                 | Result                                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A worker runs a recursive count of 1.82 s; `worker.terminate()` at 0.3 s              | its `close` fires 1.37 s later, at the statement's end; the process burns a core throughout (the implementer's probe, 4.6 s read, measured the same: `close` 5.4 s after)     |
| The same read in a child process; `SIGKILL` at 0.3 s                                  | the process is gone in 1 to 6 ms                                                                                                                                              |
| Stop flag checked between rows of `Statement.iterate()`                               | a row-producing scan stops within 2 ms of the flag; a `GROUP BY` yields its first row at 0.81 s of 1.35 s, so it stops at 0.81 s; a `count(*)` yields its only row at its end |
| A JavaScript SQL function (`db.function`) called by the statement, then `terminate()` | the statement stops within 15 ms, but only when SQLite calls the function often, which depends on the plan (once per outer row in one run, never early in another)            |
| Per reader, four readers each having read 30,000 rows                                 | worker about 41 MB, child process about 63 MB (ratio 1.5); idle, about 4 MB against 18 MB; four children ready in 8 to 14 ms                                                  |
| 10,000 rows of ten columns, one round trip                                            | `postMessage` 13 ms; child IPC with `json` serialization 7 ms, with `advanced` 23 ms                                                                                          |

What the vendored source says:

- The connection handle `bun:sqlite` exposes is a counter (`vendor/bun/src/jsc/bindings/sqlite/JSSQLStatement.cpp`,
  `nextHandleNumber`), not a `sqlite3*`, so no FFI call can reach `sqlite3_interrupt` for it.
- Neither `bun:sqlite` nor Bun's `node:sqlite` registers a progress handler; the only termination
  check inside a SQLite call is in `node:sqlite`'s `backup` (`vendor/bun/src/jsc/bindings/sqlite/NodeSqlite.cpp`, `VMTraps::NeedTermination`).
  JSC's termination trap is reached only when JavaScript runs, which is why a JavaScript SQL
  function is the one place a terminated worker notices it.
- On macOS Bun loads the system `libsqlite3`, which Apple builds without `load_extension`
  (`vendor/bun/scripts/build/deps/sqlite.ts`); on Linux and Windows SQLite is linked into Bun.

Upstream, read only: `oven-sh/bun#31014` (expose `sqlite3_interrupt`) was closed as not planned
on 2026-12-05, because a synchronous statement leaves no JavaScript free to call it on the same
thread; `oven-sh/bun#48348` (expose a progress handler or interrupt so a statement can be
bounded) is open, with an open pull request. That issue names "a Worker, terminated" as the
workaround; the first probe above shows it is not one.

### Options

| Option                                                                     | Stops a running read      | Cost and risk                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Verdict                                                                         |
| -------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| (a) Readers as child processes, killed by signal                           | yes, in milliseconds      | about 1.5x the memory per reader; the binary spawning itself with a reader entry, dispatched before the app loads; a process model operators see (`ps`, container memory, process limits); the environment scrubbed to the database path so secrets do not reach more processes; orphans when the parent is killed outright (desktop sidecar), which end with their statement; Windows needs `TerminateProcess`, Docker as PID 1 reaps them only because Bun awaits each child | the only stop available today; a change of process model, so the founder's call |
| (b) Cooperative: a stop flag checked between rows                          | only a row-producing scan | none in memory; but the slow reads that matter are aggregates (a grouped view, a total, and the true total every window carries, `L6`), which yield their first row at the end                                                                                                                                                                                                                                                                                                 | not worth building alone                                                        |
| (b') A JavaScript SQL function in every read, for the termination trap     | sometimes                 | rewrites every read's SQL (against D5), a JavaScript call per row, and an undocumented engine path whose reach depends on the plan                                                                                                                                                                                                                                                                                                                                             | rejected                                                                        |
| (c) An interrupt through FFI or a custom SQLite build                      | yes                       | the handle is unreachable, so it means a native extension of our own that installs a progress handler, built and signed for every target (Linux glibc and musl, x64 and arm64, Windows, macOS with a custom SQLite since Apple's has no `load_extension`), extracted from the binary to disk to load, driven from the main thread through `bun:ffi`, which Bun marks experimental; ADR-031 vendors source to read, never native code to ship                                   | rejected: supply-chain and maintenance cost out of proportion                   |
| (d) Accept and bound: the reader is set aside and replaced (D2 as amended) | no                        | up to twice the readers' memory and threads while reads are set aside; an abandoned read still burns a core until it ends                                                                                                                                                                                                                                                                                                                                                      | **chosen for now**                                                              |
| (e) A later Bun exposing a cross-thread stop                               | yes                       | a pin bump; nothing to ship                                                                                                                                                                                                                                                                                                                                                                                                                                                    | the path to a real stop: watch `oven-sh/bun#48348`                              |

### Decision

(d), D2 as amended above. It changes no operator contract: no new variable, no new default,
the same process model, the same posture. What would change the choice:

- **Bun ships a stop that works across threads** (a progress handler reading a shared flag, or
  an interrupt handle a worker can hand to the main thread): D2 then stops the statement through
  it, and the set-aside step stays as its fallback. A same-thread `interrupt()` would not help.
- **The cost of abandoned reads shows in the field**: `db.statement.abandoned` often above zero
  on SQLite instances, or set-aside readers at their cap. Then (a) is the answer, and it goes to
  the founder as a change of process model.

## Amendment A2 (2026-12-09) — a read of several statements runs on one reader

### The case

D1 moves a plain read issued outside a transaction. A read of several statements on one snapshot
needs its own road: `withTransaction` takes the writer's gate (`exclusive`) and runs
`BEGIN IMMEDIATE` on the server's own thread, where no deadline can fire. Criterion
`APP-SERVER-CAPACITY-READERS-011` pins the answer (DEC-1773 A3 point 4).

**Why the transaction is there.** One snapshot: the depths of a grouping (outermost level
alone, then the first two, …) are separate `GROUP BY` statements, and a write landing between
two of them would give inner groups that do not add up to their outer group. The transaction
came with the grouped read itself ("the groups describe exactly the rows the page
and `pagination.total` describe"); a calendar's day window does the same for its records and its
per-day counts.

**Census** (`rg` for `withTransaction(`, `withPromiseTransaction(` and `.transaction(` over
`src/`, tests excluded, 2026-12-09: 63 matches outside comments, each body read). Two only read:

| Site                                                                             | Read                                                                                  | Who can reach it                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/infrastructure/database/table-queries/crud/crud-group.ts:365` (two levels+) | a list, view, aggregate or binned read grouped on several levels (`record-groups.ts`) | every caller the table's read permission admits, a signed-out visitor included where the table admits one (the records API judges a request without a session as the visitor, `src/presentation/api/pages/caller-table-reader.ts`), and a public page's data plan |
| `src/infrastructure/database/table-queries/crud/crud-day-window.ts:330`          | a calendar period: its records and each day's count (`calendar-day-window.ts`)        | the same audience                                                                                                                                                                                                                                                 |

The other matches write, or are not a database transaction (a write-unit callback). Some write only on one branch (a signature reminder counts, then rotates a
link only under its cap): those are write transactions by intent, held for their lock, and stay
on the writer. Exports, the console's tables overview, a chart's binned extents and search open
no transaction: their statements are plain reads, which D1 already moves.

### What was measured

Bun 1.4.5, Apple-silicon laptop, load average 20 to 71 (other lanes running): ratios and
orders only. Probes in lane scratch, a few dozen lines each.

| Probe                                                                                                   | Result                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `query_only` connection: `BEGIN`, count, the writer commits a row, count, `GROUP BY`, `COMMIT`, count   | 3, 3, groups of the 3, then 4: one snapshot from the first read to the end. Without `BEGIN`: 4 then 5                                                          |
| `BEGIN IMMEDIATE`, and an `INSERT` inside `BEGIN`, on that connection                                   | both refused, `SQLITE_READONLY`; the writer inserts freely while the reader's `BEGIN DEFERRED` is open                                                         |
| `wal_checkpoint(TRUNCATE)` on the writer while a read transaction is open, then after it ends           | `busy: 1`, then `busy: 0, log: 0`                                                                                                                              |
| The writer's `PRAGMA data_version` around a reader's `BEGIN`, read, `COMMIT`                            | unchanged                                                                                                                                                      |
| A worker idle inside an open read transaction, `terminate()`                                            | closed in 4 ms; the checkpoint then completes                                                                                                                  |
| One message, `BEGIN DEFERRED`, two statements of about 330 ms, `ROLLBACK`; then `terminate()` at 201 ms | whole: 679 ms with a note after each statement. Terminated: closed at 357 ms (end of the first), nothing delivered, the second never ran, checkpoint completes |
| The same, the second statement sent as its own message                                                  | the queued message never ran                                                                                                                                   |

### Options

| Option                                                                                 | Off the server's thread | Snapshot  | Cost and risk                                                                                                                                                                     | Verdict                                                                |
| -------------------------------------------------------------------------------------- | ----------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| (a) The statements as one batch, one message, one reader, in a read transaction        | yes                     | yes (WAL) | the caller hands over statements already built; a statement built from an earlier one's rows does not fit (none does today)                                                       | **chosen**                                                             |
| (a') A reader pinned for a transaction body (`BEGIN` … `COMMIT` over several messages) | yes                     | yes       | a reader idle in a transaction while the body awaits anything, holding a slot and a WAL read mark; a second watch shape for the gaps; set-aside of a reader between statements    | the extension if a read ever needs (a)'s missing case; not built ahead |
| (b) One statement for every depth (`UNION ALL` of the depths, padded keys)             | yes (D1)                | yes       | rewrites the SQL on both engines (against D5 and the parity specs), per-depth order, limit and first-level ranking in subqueries, and fixes the grouping only, not the day window | rejected as the mechanism; a later per-read optimisation if measured   |
| (c) Leave it on the writer, bounded by admission                                       | no                      | yes       | the thread stays frozen for the read's length, its deadline cannot fire                                                                                                           | rejected                                                               |

### Decision: D6

1. **Declared, never inferred.** A read of several statements on one snapshot calls
   `readInOneSnapshot(database, statements)`, a primitive of its own. No route is chosen from
   SQL text, and `withTransaction` stays for writes.
2. **SQLite with readers: one message to one reader.** The worker runs its own fixed
   `BEGIN DEFERRED`, each statement, and `ROLLBACK` in a `finally`: a read transaction ends by
   rollback, so its end can never write. The snapshot starts at the first statement and holds
   to the last. A write inside it, or `BEGIN IMMEDIATE`, is refused by the reader's
   `query_only`.
3. **Watched as one read (D2).** Its turn may refuse it before `BEGIN`. The request's
   abandonment and deadline cover the whole batch; the statement timeout covers each statement,
   restarted on a note the worker posts between statements, as PostgreSQL's
   `statement_timeout` is per statement. Given up, it is answered at once and its reader set
   aside; the termination lands at the next statement boundary, so the rest never runs and an
   abandoned batch stops sooner than one long statement could. Given up while the set-aside cap
   is reached (D2), the batch is held on its reader and runs its remaining statements until a
   set-aside slot frees and takes it; the rest then never runs. Rows travel only in the final
   message: never half-delivered.
4. **Admission.** A batch is one active read on the pool from its turn to its answer.
5. **Counts identical (D5).** Each statement is counted as it is today; the batch records one
   transaction opened, as today's `withTransaction` did, so `perf:check` and the automation run
   costs do not move.
6. **Read-your-writes (D4).** A request's own write has committed before its batch starts, so
   the snapshot holds it. Inside a write transaction's body the primitive is refused like any use
   of the shared client (`InTransactionBody`): that body reads through its `tx`.
7. **The cache (ADR-070).** A reader never commits and does not move the writer's
   `data_version`; the cache's stamp is read before the batch, as before a single read. What
   changes: cache probes no longer queue behind a grouped read.
8. **Without readers** (`:memory:`, no pool): today's transaction on the writer, through the
   gate, with `BEGIN DEFERRED`.
9. **PostgreSQL: no change.** The primitive runs today's transaction, at the engine's
   isolation level (`READ COMMITTED`). `REPEATABLE READ, READ ONLY` there would change PostgreSQL's
   statements and counts, and is not part of this record.

**What it must preserve** (the answer to the reader branch's audit point 6): every depth from
one snapshot; never a partial answer; a write never on a reader; the reader count and the
set-aside cap of D2; the statement and transaction counts; read-your-writes; PostgreSQL
unchanged.

### Enforcement

`SC3.4` in `.claude/rules/server-capacity.md`. A gate that classifies a transaction body as
read-only cannot be written cheaply: the statements are built in helpers of other files, and a
runtime signal ("this transaction read only") is wrong for the write transactions that write on
one branch only. So, by the two-tier rule (`docs/architecture/patterns/performance-checklist.md`
§6):

- **Tier 1, with the build**: a lint refusing the transaction module in
  `src/infrastructure/database/table-queries/crud/**` and `query-helpers/**`, where every request
  read is assembled and both cases live, its message naming `readInOneSnapshot`. It cannot land
  before the build (both files import it today); `repo-toolchain-architect` writes it in the
  build's change-set.
- **Tier 2**: the checklist's read-only transaction census row, promoted to a drift census when
  one turns up outside the linted trees.

### Build hand-off (`spec-implementer`, in order)

On the reader branch's files. Each step keeps `APP-SERVER-CAPACITY-READERS-001` to `-010`, the
`crud-group` unit and PostgreSQL tests and the reader pool tests green.

1. **Protocol and worker** (`sqlite-reader-protocol.ts`, `sqlite-reader-worker.ts`): a batch
   request (`id`, statements with their params and shape), a progress note after each statement,
   one answer with the rows in order. The worker runs `BEGIN DEFERRED` … `ROLLBACK` in a
   `finally`, and treats a message arriving while its connection is still in a transaction as a
   defect (the reader is lost and replaced). Unit: snapshot across a concurrent commit; a write
   refused; rollback on failure.
2. **Pool** (`sqlite-reader-pool.ts`): a batch takes a reader like a read, counts as one active
   read, is given up and set aside like one; the statement timer restarts on each note. Unit:
   given up mid-batch, the caller is rejected once, no rows arrive, the reader is set aside.
3. **Client** (`sqlite-serialized-client.ts`): the batch through the pool, each statement
   through the logger tap and `beginDbWork`; without readers, the gate with `BEGIN DEFERRED`.
4. **Primitive** `readInOneSnapshot` in `src/infrastructure/database/`: an Effect taking the
   request's signal, recording one transaction opened, refused inside a transaction body; on
   PostgreSQL today's transaction running each statement.
5. **Callers**: `crud-group.ts` reads its catalog questions (trash column, masks) on the shared
   client, builds every depth, and hands the depths to the primitive when there are two or more;
   one level stays a plain read. `crud-day-window.ts` hands its two statements over the same way.
6. **Green**: `-011` un-`fixme`d and GREEN three runs in a row; the day-window and grouping specs
   on both engines; `perf:check --counts` identical on the grouping and calendar shapes;
   `SQL Read Shape`'s day-window source still records exactly two statements (its fake runner
   answers `transaction`; a toolchain fix if it needs the primitive). The story's point 1 note
   that several levels do not hold is `product-specs-architect`'s to lift.

## Review

**Review date**: when the W2-1 lane is briefed, at its integration (as built), at every Bun pin
bump (is `oven-sh/bun#48348` shipped?), and 2027-06-08.
