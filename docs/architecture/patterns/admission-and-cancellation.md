# Admission, Cancellation, Single-Flight and the Statement Timeout

> **Status: built** A line marked _decided_ is a ruling the build meets.
>
> **Rules**: `SC2` to `SC5` in `.claude/rules/server-capacity.md`, `DL4.3` and `DL4.8` in
> `.claude/rules/data-loading.md`. **Decision**:
> [ADR-073](../decisions/073-performance-architecture.md) D3 and D7;
> [ADR-074](../decisions/074-sqlite-reads-off-the-server-thread.md) for SQLite.
> **Review**: `performance-checklist.md` beside this file.

---

## Table of Contents

1. [Why](#why)
2. [Part 1: admission classes and the fast refusal](#part-1-admission-classes-and-the-fast-refusal)
   - [The final shape (as built, 2026-12-11)](#the-final-shape-as-built-2026-12-11)
3. [Part 2: cancellation at both ends](#part-2-cancellation-at-both-ends)
4. [Part 3: single-flight is not caching](#part-3-single-flight-is-not-caching)
5. [Part 4: the default statement timeout](#part-4-the-default-statement-timeout)
6. [Part 5: the browser waits, it never re-asks](#part-5-the-browser-waits-it-never-re-asks)
7. [Enforcement](#enforcement)
8. [Common pitfalls](#common-pitfalls)

---

## Why

An instance with no ceiling and no deadline does not refuse anyone past its capacity: it slows
everyone, and every abandoned read keeps costing (the 2026-12-04 audit's Run 1 is the measurement
behind this page). The product promise asks the
opposite: beyond the promise's two figures (DEC-1791: 200 people working together on PostgreSQL, 50 on SQLite; a crowd in the same second served within N s), the extra readers are
told at once that the app is busy and when to try again.

"The server computes" (ADR-073 D1) sends every interaction to the server, so this part is a
condition of every later conversion.

## Part 1: admission classes and the fast refusal

**Rationale.** A queue with no bound turns overload into a hang for everyone. A bounded queue
with classes keeps the reader's own action fast and pushes the work nobody is waiting on to the
back.

The four classes, highest first:

| Class                 | Members                                                                        | Under saturation                                      |
| --------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------- |
| 1. Own action         | the reader's own write; her own interaction (sort, filter, page, open a panel) | served first; **a write is never refused for a read** |
| 2. Page load          | sign-in, a page load, a page partial                                           | refused past the queue: the "busy" page               |
| 3. Background refresh | re-reads after other people's writes, reconnect re-reads                       | waits first; refused before class 2                   |
| 4. Export, automation | exports, automation runs                                                       | automation runs wait `queued` durably, never refused  |

**Who may claim a place** (DEC-1766 A1). A line marked _decided_ was ruled before its build and
is held by the admission service's unit contract.

- **A write takes a read's place.** Arriving at a full line, a write takes the place of the
  lowest waiting read. It is answered busy only when every waiting place already holds a write,
  when none may wait (`SOVRIUM_MAX_QUEUED_REQUESTS=0`), or after waiting its whole deadline, and
  then it has not started (`SC2.3`).
- **No credential, no write rank** (_decided_). A request carrying no
  session cookie, no `Authorization` and no `x-api-key` ranks at most `page-load` and is never
  counted as a write. Presence only: admission verifies nothing and reads nothing, and the
  per-address ceiling applies to every request.
- **The per-address ceiling comes first** (_decided_). `API_IP_RATE_LIMIT`
  is counted at arrival, before the line, and answers `429` without taking a waiting place.
- **What a turn covers.** A turn bounds the work up to the answer's first byte (today: a streamed
  answer gives its turn back there). An export holds its turn for its whole build (_decided,
  landing with its item_).

**Shape (design).** One admission service per instance (an application port, a Live in
infrastructure; E3: a `Layer.effect` with `Effect.acquireRelease` if it holds a resource). A
route or page funnel names its class in one literal table read by the middleware; the table is
what `Admission Class Census` checks against the real route chain. Past the queue the answer is
`503` with `Retry-After`, produced in under 1 s; a page load gets a plain page ("This app is busy
right now. It will try again in N seconds.") that retries by itself. Reuse `refuseFullQueues`
(`src/presentation/api/automations/webhook-admission.ts`) for the `503` shape and
`startInTrackedBackground` (`src/application/use-cases/automations/tracked-background.ts`) for
work that leaves the request. Answers carry `Server-Timing` `queue`, `db` and `total` when the
operator turns it on; queue depth and refusals per class are gauges the harness reads.

```typescript
// ✅ the class comes from the one table; the refusal is typed and fast
const admitted = yield * Admission.enter(classOf(route)) // fails with AdmissionRefused
// ❌ a per-route ad hoc limiter, or a class chosen at the call site
if (inFlight > 50) return c.json({ error: 'busy' }, 503)
```

**Sizes** are engine defaults with an env var override, identical self-hosted and on Cloud
(ADR-020 D1), never a config key (ADR-069).

### The final shape (as built, 2026-12-11)

Ruled by DEC-1781, DEC-1782 and its A1; recorded in ADR-073 "As built: admission's final shape",
which carries the measurements. What a change to admission must keep:

- **The line is 64 wide on both engines** (`SOVRIUM_MAX_ACTIVE_REQUESTS`): it bounds the requests
  at work whatever they wait on. It is not a database size and is never derived from one. The
  class order lives in the line, and only there.
- **The database has no gate.** PostgreSQL: one request pool (`DATABASE_POOL_MAX`), statements in
  arrival order, saves among them. SQLite: the readers beside the one writer.
- **Refuse early, never late.** A body-less read whose wait the line cannot meet, at the rate it
  gives turns back while full, is answered busy at once (`http_admission_refused_early_total`),
  never before 8 turns given back while full, never a write, never an automation call.
- **A turn is taken once the body has arrived**, a body of unknown length included (within
  `API_BODY_LIMIT_BYTES`). A bucket upload takes its turn on arrival: its work happens while its
  body arrives.
- **Waits below the line are seen**: `db_pool_waiting` (a floor, exact once every connection is
  busy) and `db_sqlite_readers_waiting`.
- **A save and a slow read share the pool**: on PostgreSQL a save waits its turn for a connection,
  bounded by the reads' deadline, the statement timeout and cancellation. The `load-saves` shape of
  `perf:check` is the measurement of that wait.

```typescript
// ✅ one request pool: a save is sent like any statement, the driver queues it in arrival order
await db.insert(orders).values(order)
// ❌ a second gate below the line: an order, a share or a reserve at the database (illustrative)
if (isWrite(statement)) return writesPool.run(statement) // built, measured, refused (DEC-1782 A1)
```

**Rejected, by measurement** (each correct by its criteria, each slower for readers on the
200-person burst; ADR-073 carries the figures):

- **A line sized to the database's places**: the wait moved into the line and became slow refusals.
- **A class-ordered gate at the database**: a fast sort bought with busy pages; even in arrival
  order the gate doubled first content.
- **A save reserve** (a quarter of the connections for writes): every page load paid for the
  connections reads lost.

## Part 2: cancellation at both ends

**Rationale.** A deadline that answers but does not stop the work leaves the work running; under
load the abandoned work is most of the load.

- **Browser** (`DL4.3`, `[now]` since 2026-12-10). An island read passes on the abort signal
  TanStack hands its `queryFn`, so leaving a page or replacing a read aborts the old one; a read
  several callers share is aborted in the browser when its last caller leaves
  (`islands/runtime/coalesced-read.ts`). `planned-query.ts` carries no signal of its own (a planned
  read forwards it only if its `queryFn` does); `sovrium/island-read-forwards-signal` holds every
  `queryFn` site, with no suppression left.
- **Server** (`SC3.1`, `SC3.2`). For an API read (`GET`, `HEAD`, `POST /api/reads`) the
  request's `AbortSignal` reaches the driver; `DATABASE_STATEMENT_TIMEOUT_MS` bounds the
  statements of a page `GET`. For the API read:
  `Effect.tryPromise({ try: (signal) => … })` passes it on, and an interrupted fiber cancels the
  PostgreSQL statement. `Effect.timeout` alone bounds the answer, not the work
  (`bounded-database-fan-out.md` Part 2).
- **SQLite** (ADR-074 D2, amendment A1): a running statement runs to its end. `bun:sqlite`
  cannot interrupt it, and terminating the Bun Worker it runs on does not stop it either: the
  worker closes when the statement returns. Only a statement still queued is dropped. Without
  the reader pool every statement holds the server's thread; with it (ADR-074 D1) a running
  read holds only its reader and the instance keeps answering. Either way the abandoned
  statement is counted by `db.statement.abandoned` until it ends. Its reader is set aside for a
  fresh one (D2), up to as many set aside as the pool's `limit`; past that cap the given-up read
  keeps its reader, and the first set-aside slot that frees takes the oldest read so held. A spec
  asserts the queued case, and for a running read the reader and the answer, never the
  statement's stop.
- **A read of several statements on one snapshot** (`SC3.4`, ADR-074 D6) is one batch for one
  reader through `readInOneSnapshot`, never a `withTransaction`: on SQLite a transaction takes
  the writer and runs on the server's thread, where no deadline can fire. The batch is watched as
  one read: given up and set aside, the statements after the running one never start. Given up
  while every set-aside slot is taken, it is held on its reader and **runs its remaining
  statements** until a set-aside slot frees and takes it; only then does the termination land at
  the next statement boundary. `sovrium/no-transaction-on-read-path` keeps the transaction module
  out of the table read queries.

```typescript
// ✅ the depths of a grouping, one snapshot, on a reader
const depths = yield * readInOneSnapshot(database, statements, onFailure)
// ❌ a transaction that only reads: the server's thread, for the whole read
yield * withTransaction(db, (tx) => runEveryDepthOn(tx), onFailure)
```

- **Never a started write** (`SC3.3`): once a write has begun it completes, even if its reader
  left. Cancellation applies to reads and to writes not yet started.

The harness counts statements still running after an abandon; for reads on PostgreSQL the
target is zero.

## Part 3: single-flight is not caching

**Rationale.** One write makes every open tab re-read at the same instant; 200 tabs asking the
same aggregate compute it 200 times.

Identical **pure** reads in flight share one computation (`SC4.1`). The key is the read, the
write generations it depends on and the caller's permission fingerprint, so two callers with
different verdicts never share. When the computation settles, the entry is dropped: **nothing is
kept**. Today's shape to copy: `startRead` in
`src/infrastructure/forms/busy-times-cache-live.ts` (an `inFlight` deferred per entry, cleared in
`Effect.ensuring`).

```typescript
// ✅ share the computation still running, keep nothing after it
const shared = inFlight.get(key) ?? start(key, read) // removed on settle
// ❌ add the read to the read-set cache so the burst hits
FOLLOWED_TABLE_OPTIONS.push('comments') // a cache widening: its own decision
```

Widening ADR-070's cache is a separate decision with its own security review (`SC4.2`). A
read-model run that may act is never shared.

## Part 4: the default statement timeout

**Rationale.** A statement with no timeout outlives its request and holds a connection.

The engine sets `statement_timeout` to the request deadline by default; the existing
`DATABASE_STATEMENT_TIMEOUT_MS` overrides it (`SC5.1`). Built as the request's statement scope
(`src/infrastructure/database/sql/statement-abandonment.ts`): past the request's deadline the
request is answered `504` and its statements are abandoned (a PostgreSQL read is cancelled, a
queued one never sent); the variable, when set, is sent to PostgreSQL as `statement_timeout`
(`postgres-client-options.ts`) and applies shorter or longer. Migrations and backups run without
it. A timeout is counted (a gauge the harness reads), never swallowed silently (E6). On
SQLite the timeout has the same limit as cancellation (ADR-074 D2): it drops a queued statement
and never stops a running one.

## Part 5: the browser waits, it never re-asks

**Rationale.** A retry after a timeout doubles the work exactly when the server is busiest.

- After a deadline the island keeps waiting for the late answer; it never sends the read again
  (`DL4.8`).
- On a `503` it waits `Retry-After` plus jitter, never less; after two refusals it offers a Retry
  button. Writes already show the wait for a `429`
  (`src/presentation/islands/runtime/write-refusal.ts`); reads and `503` are the gap
  (`src/presentation/islands/runtime/batched-read.ts`).
- The last data stays on screen with a quiet "updating paused" mark; a background refresh never
  shows an error.

## Enforcement

| Rule                | Held by                                                                           | When                                                                                           |
| ------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| SC2.1               | `Admission Class Census` (drift check over three real boots' route tables)        | built                                                                                          |
| SC2.2, DL4.8        | unit contracts on the admission service and the islands' retry policy             | built; a queued request waits up to `API_TIMEOUT_MS`; the tab panel fetch waits on a `503` too |
| SC2.4               | `Page Read Width Census` (every page reader read in the one width)                | built                                                                                          |
| SC3.1, SC3.2, SC5.1 | signal and timeout unit contracts, both dialects; `load-concurrency` cancellation | built for API reads                                                                            |
| DL4.3               | `sovrium/island-read-forwards-signal` (0 suppressions since 2026-12-10)           | built                                                                                          |
| SC4.1               | unit contract (N identical concurrent reads, 1 computation)                       | built; off with read replicas                                                                  |
| SC3.3, SC4.2        | review: discipline only                                                           | `performance-checklist.md`                                                                     |
| SC3.4               | `sovrium/no-transaction-on-read-path`; elsewhere the checklist's census           | built                                                                                          |

## Common pitfalls

- **`Effect.timeout` mistaken for cancellation.** It answers; the statement keeps running.
- **Single-flight built by widening the cache.** It changes what is kept, and needs a security
  review; single-flight keeps nothing.
- **A refusal that waits.** A `503` built after the queue wait is not fast; refuse at admission.
- **Retrying a read in the island.** TanStack's `retry` belongs to the runtime wrapper only.
- **Cancelling a write.** A reader who submitted and left has still written.
- **A transaction for a consistent read.** On SQLite it holds the server's thread; use the
  read batch (`SC3.4`).
- **Claiming a SQLite statement stops.** Only queued statements are dropped; `worker.terminate()`
  waits for a running statement to return (ADR-074 A1).
