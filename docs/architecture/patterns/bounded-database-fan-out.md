# Bounded Database Fan-Out

> **Standing rule**: every concurrent fan-out that can reach the database must state its width. `Promise.all` cannot state a width; `Effect.all(..., { concurrency: n })` requires one.
>
> **Enforcement**: `sovrium/no-unbounded-promise-fanout` (ESLint, `error`) over `src/infrastructure/database/**` and `src/application/**`.

---

## Table of Contents

1. [The failure this prevents](#the-failure-this-prevents)
2. [Part 1 — Width is the hazard, not query count](#part-1--width-is-the-hazard-not-query-count)
3. [Part 2 — An Effect timeout bounds the response, never the resource](#part-2--an-effect-timeout-bounds-the-response-never-the-resource)
4. [Part 3 — Collapsing a bucket grid: conditional aggregation](#part-3--collapsing-a-bucket-grid-conditional-aggregation)
5. [Enforcement](#enforcement)
6. [Review checklist](#review-checklist)

---

## The failure this prevents

An endpoint that draws a chart over every table is the shape to keep in mind (the rule was written
for this one, 2026-07-25):
`GET /api/admin/tables/overview` reads several figures per table and per bucket of time. Written as a
raw `Promise.all` inside an `Effect.tryPromise`, its query count would scale as `tables × buckets`,
and `buckets` is a _display_ choice made per request, so a wider chart would silently widen the
**database** fan-out.

The count is the visible half. The hazard is the **width**: an unbounded fan-out as wide as
`DEFAULT_DATABASE_POOL_MAX`
(`10`, in `src/domain/models/process-env/database/database-dialect.ts`) takes every pooled
connection, and everything else, a session lookup included, queues behind it.

Two things follow, and they are the whole content of this document:

- **A fan-out of 10 against a pool of 10 is total starvation.** Reducing the
  query count alone does not change that.
- **Nothing else in the request path replaces the bound.** Not the per-block
  latency guard, not a retry, not a circuit breaker. Bounded fan-out is the only
  back-pressure. See [Part 2](#part-2--an-effect-timeout-bounds-the-response-never-the-resource).

The canonical worked example is the `QUERY BUDGET` header note in
`src/infrastructure/database/repositories/tables/tables-overview-repository-live.ts`.

---

## Part 1 — Width is the hazard, not query count

### The rule

A fan-out's width must be a **stated, reviewable argument**, not an emergent
property of whatever array happens to be in scope.

```ts
// ❌ Width is `names.length`. Nobody chose it; nobody can review it.
Effect.tryPromise({
  try: () => Promise.all(names.map((n) => queryOne(n))),
  catch: (cause) => new DbError({ cause }),
})

// ✅ Width is 2. It is an argument, so a reviewer can argue with it.
Effect.all(
  names.map((n) =>
    Effect.tryPromise({ try: () => queryOne(n), catch: (cause) => new DbError({ cause }) })
  ),
  { concurrency: 2 }
)
```

This is not a style preference. `Effect.all` is not faster and not safer by
itself — the _ceiling argument_ is the entire value.

### Decision criteria for choosing a width

Ask these four questions **in order**. The first one that yields "hot" decides.

| #   | Question                      | Answer that raises the stakes               | Consequence                                                                               |
| --- | ----------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1   | Which connection does it use? | The **shared pool** (the `Database` client) | Every concurrent branch takes a pool slot. Cap at **2**.                                  |
| 2   | Is it inside a transaction?   | Yes — a single `tx` handle                  | All branches serialise on one connection. Width buys no throughput; cap low for clarity.  |
| 3   | Is it on a request path?      | Yes                                         | Width multiplies by concurrent requests. Also needs a **cross-request** gate (see below). |
| 4   | What bounds the width?        | Caller input (payload, `limit`, row volume) | Unbounded in practice. Must be capped.                                                    |

**Default for shared-pool work: `concurrency: 2`.** The DB-bound precedent is
`src/infrastructure/database/views/view-generators.ts`. Two concurrent
statements leave eight of the ten default slots for the rest of the process,
which is exactly what keeps one roll-up from starving the auth middleware.

### "Config-bounded" is not a safety argument

An overview's width is the number of configured tables, not anything a caller could inject. That is
not a bound, for two reasons:

1. **Config is not small.** Ten tables is an ordinary Sovrium app, and ten is the
   entire default pool.
2. **A second bound multiplies it.** When `buckets` comes from the request, the
   product `tables × buckets` is bounded by nothing either factor promises
   alone.

Treat "the width comes from config" as a statement about _provenance_, not
about _magnitude_. It is only a safety argument when combined with an actual
number and a statement about which connection the work runs on.

### Width alone is not enough on a request path

Bounding a single request to 2 still lets `N` concurrent requests reach `2N`.
Hot admin roll-ups additionally serialise **across** requests with a semaphore —
`ADMIN_TABLES_OVERVIEW_MAX_CONCURRENT` and `ADMIN_OVERVIEW_MAX_CONCURRENT`.
Per-request width and cross-request admission are different controls; a hot
endpoint needs both.

### When unbounded is legitimate

`Effect.all(..., { concurrency: 'unbounded' })` is allowed and is **not** what
the lint rule targets — it states its width, it just states "no ceiling". It is
defensible when _all_ of these hold, and the call site must say which:

- the work runs on a **dedicated** connection, or is serialised inside a single
  transaction, and
- it runs **boot-only**, before the HTTP listener accepts traffic, and
- the width is config-bounded **and** each branch is cheap.

Sanctioned examples, all boot-time DDL on a transaction connection:
`src/infrastructure/database/sql/sql-execution.ts`,
`src/infrastructure/database/schema/schema-initializer.ts`.

The one remaining raw `Promise.all` of this shape —
`src/infrastructure/database/schema/schema-initializer-execute.ts` — carries a
written `FAN-OUT WIDTH:` note giving three independent reasons plus the
conditions that would invalidate each, and an `eslint-disable-next-line` that
points at it. That is the required form for an exception.

---

## Part 2 — An Effect timeout bounds the response, never the resource

This part exists because the wrong answer is plausible enough to be reached again.

### The misdiagnosis (do not repeat it)

The tempting reading of a starved pool is that the per-block latency guard
(`withBlockTimeout`, `src/application/use-cases/admin/overview-block-timeout.ts`)
cannot fire, because `Effect.timeoutTo` cannot interrupt an
uninterruptible effect, and that `Effect.disconnect` is the answer.

**That is wrong on both counts.**

- `Effect.tryPromise` compiles to `core.async`, which builds an `OP_ASYNC`
  primitive (`vendor/effect/packages/effect/src/internal/core-effect.ts`,
  `internal/core.ts`). `OP_ASYNC` is **interruptible**. The timeout fires.
- `Effect.disconnect` addresses `Effect.uninterruptible` regions. There is no
  uninterruptible region here, so it changes nothing.

### What is actually true

**Interrupting the fiber does not cancel the underlying database promise.**

When `Effect.tryPromise` is given a **zero-argument** `try` callback — the
overwhelmingly common form — Effect takes this branch:

```ts
// vendor/effect/packages/effect/src/internal/core-effect.ts
if (evaluate.length >= 1) {
  return core.async((resolve, signal) => { evaluate(signal).then(...) })  // signal forwarded
}
return core.async((resolve) => { evaluate().then(...) })                   // NO signal
```

No `AbortSignal` reaches the callback, so no canceler is registered, so
`unsafeAsync`'s interrupt handler resolves to `void_` — it does nothing
(`internal/core.ts`). The fiber unwinds; the driver keeps executing the
statement and **keeps holding its pooled connection until it completes**.

So the timeout returns a zero tile to the caller on schedule, while the statement keeps its
connection until it completes.

> **An Effect-level timeout bounds the RESPONSE. It never bounds the RESOURCE.**
> Latency guards are not back-pressure. The only back-pressure is bounded fan-out.

`withBlockTimeout` is still correct and should stay: it does the job it claims
(a slow domain degrades to its zero tile instead of pushing the whole roll-up
past `API_TIMEOUT_MS`). It simply must not be mistaken for pool protection.

### If you genuinely need to cancel the work

Declare the signal parameter and hand it to the driver — that is the branch
Effect provides:

```ts
Effect.tryPromise({
  try: (signal) => driverCallThatAcceptsAnAbortSignal({ signal }),
  catch: (cause) => new DbError({ cause }),
})
```

This only helps if the driver actually honours the signal. For pooled SQL work
in Sovrium today, it generally does not — which is why bounded fan-out, not
cancellation, is the control we rely on.

---

## Part 3 — Collapsing a bucket grid: conditional aggregation

Reducing width is the safety fix; reducing _count_ is still worth doing, and
there is one portability trap in how you do it.

To collapse a per-bucket time series into a single statement, use **conditional
aggregation** — one `SUM(CASE WHEN … THEN 1 ELSE 0 END)` per bucket, as
columns:

```sql
SELECT
  SUM(CASE WHEN created_at >= $1 AND created_at < $2 THEN 1 ELSE 0 END) AS bucket_0,
  SUM(CASE WHEN created_at >= $2 AND created_at < $3 THEN 1 ELSE 0 END) AS bucket_1
FROM some_table
```

**Do NOT `GROUP BY` a computed bucket index.** That requires date arithmetic,
and date arithmetic is dialect-divergent across the two supported engines:

| Engine     | Epoch extraction        |
| ---------- | ----------------------- |
| PostgreSQL | `EXTRACT(EPOCH FROM …)` |
| SQLite     | `strftime('%s', …)`     |

`CASE WHEN` is ANSI and behaves identically on both, so one query shape serves
both dialects with no branching. The cost is a wider column list, which is
bounded by the bucket count and cheap.

On the overview endpoint that is one query per table, flat across every period, in place of
`4·tables + buckets·tables`.

**Proving a collapse in a spec.** Start the server with `SOVRIUM_DB_QUERY_HEADER=on` and read
`X-Sovrium-Db-Queries` at two row counts: the same number at both is the proof. Assert first that the
header is present, because without it both reads are `NaN` and `expect(NaN).toBe(NaN)` passes. The
header counts statements, not concurrency, and it cannot see one statement that loads a whole table:
assert `X-Sovrium-Db-Rows` as well.

> **Dialect footgun in the same area**: read through `executeRawTypedOn`, never
> the client's `.execute()`. `.execute()` is a PostgreSQL-client method; the
> SQLite client has only `.run()`/`.all()`/`.get()`, and a `catch → 0` guard around the read
> would turn the `TypeError` into a zero. `PortableDb` types `.execute` optional, so a direct
> call fails the typecheck.

---

## Enforcement

### The rule

`sovrium/no-unbounded-promise-fanout` — `eslint/rules/no-unbounded-promise-fanout.ts`,
wired in `eslint/concurrency.config.ts`. Severity **`error`**.

**Scope**: `src/infrastructure/database/**` and `src/application/**`, excluding
`*.test.ts` / `*.spec.ts`. `src/presentation/**` is out of scope — for the
reason in [the next section](#why-presentation-is-excluded-and-what-that-costs).

**What it reports** — a `Promise.all` / `Promise.allSettled` that is either:

1. **lexically inside** a boundary callback — the function passed as `try:` to
   `Effect.tryPromise({ … })`, or a function passed directly to
   `Effect.promise(…)` / `Effect.tryPromise(…)`, at any nesting depth; or
2. **one hop from** a boundary — it sits in a named function of the _same
   module_ that is called from inside such a callback. This is the "feeding an
   Effect" case: extracting the fan-out into a helper does not reduce the pool
   pressure.
3. **reaching a RUNNER** — the opposite arrow, opt-in behind `runners` /
   `runnerModules`. See
   [the shape table below](#why-presentation-is-excluded-and-what-that-costs);
   its resolution is transitive within a module and follows a binding imported
   from a declared runner area, so the "one hop, same module" policy in (2)
   describes the boundary matcher **only**.

**What it deliberately does not report**: `Effect.all` with a stated width
(including `concurrency: 'unbounded'` in a tree outside the armed glob),
`Promise.race` (a timeout guard, not a fan-out), anything outside the two trees,
and anything in tests. It **does** report
`Effect.all(…, { concurrency: 'unbounded' })` inside the armed glob — that width
is stated, but stating "no ceiling" reopens the hazard through the rule's own
recommended API.

The rule is **purely syntactic** — no type information, no cross-module call
graph. It is a proxy, and it accepts false negatives (a helper imported from an
undeclared module is not followed) in exchange for being fast and deterministic.
Its behaviour in every direction is pinned by
`eslint/rules/no-unbounded-promise-fanout.test.ts`, including a back-compat case
per opt-in key proving the prior behaviour is unchanged when the key is absent.

### Why presentation is excluded, and what that costs

**The page reads have their own gate** (since 2026-12-09). `Page Read Width Census`
(`scripts/drift/check-page-read-width-census.ts`) holds every read of the page reader
`DataSourceDb` in the request's one width (`READS_IN_TURN`, `PAGE_DATA_PLAN_WIDTH`), in place of the
widening of this lint to `src/presentation/**` that ADR-073 planned (W0-7): the width of a
page's reads is held at the leaf, where no `Promise.all` detector can see it.

**This document is the authoritative home for the scope.** The comment atop
`eslint/concurrency.config.ts` states it in one line and points here.

**The scope is the set of layers whose fan-out this rule describes truthfully**, which is not the
same set as "the layers that own pooled database work". Presentation API routes are composition
roots: they run Effect programs against the live pool, so the standing rule at the top of this page
binds them too. Three detection shapes exist (2026-09-01), each opt-in behind its own key:

| Shape                           | Key             | Catches                                                                                                                        |
| ------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Promise → Effect (the original) | —               | `Promise.all` inside, or one hop from, a boundary callback.                                                                    |
| Effect → Promise                | `runners`       | `Promise.all` whose argument reaches a RUNNER, transitively through same-module helpers.                                       |
| Imported specifier              | `runnerModules` | A runner reached through a binding imported — statically or via `await import` — from a declared runner area, at any distance. |

`runnerModules` resolves a runner by the **module a binding comes from**: a rule about provenance,
deliberately not a list of function names, because a name list is the artifact that rots.

**The glob stops where the message stops being true.** The rule's message names the connection pool
and prescribes a width of 2. The storage fan-outs of `src/presentation/**` run on `StorageService`,
which takes no pooled connection, so the same words would be wrong advice there. Telling the two
apart means knowing which Layer a program is provided, which is a hand-kept name list. A
storage-width rule would be a different rule, with its own number; an exemption that says "the rule
is mistaken about the resource" is a rule defect, not an exception
([ADR-019](../decisions/019-eslint-architectural-exceptions.md)).

**A fixed-width literal is readable, so it is exempt where the width is what the rule asks for.**
`Effect.all([a, b], { concurrency: 'unbounded' })` has a width you count by reading it.

| Matcher                 | Fixed-width literal exempt?               |
| ----------------------- | ----------------------------------------- |
| `unboundedRunnerFanout` | Yes                                       |
| `unboundedConcurrency`  | Yes                                       |
| `unboundedFanout`       | **No** — reports on `Promise.all([a, b])` |

The collection is read at **argument 0** (`Effect.all(xs, opts)`, `Effect.forEach(xs, f, opts)`). The
exemption's edges are pinned by `RuleTester` cases: a leading spread, a spread among fixed elements,
a non-literal collection, data-last `Effect.allWith`, and an `ObjectExpression` record, none of which
is exempt.

**In presentation, the bound is held by query-count specs and by review**:
`specs/records-api/query-cost.spec.ts`,
`specs/automations/connections/per-user-tokens.spec.ts`,
`specs/ai/agents/permissions.spec.ts`, and
`specs/tables/field-types/attachment/attachment-upload-integration.spec.ts`. A count proves a count:
`X-Sovrium-Db-Queries` is a monotonic counter, so a change that bounds a **width** without changing
the count is read by a reviewer. Read every presentation-layer `Promise.all` that way.

### Exceptions

False positives are silenced with `eslint-disable-next-line` **and a written
reason**, per [ADR-019](../decisions/019-eslint-architectural-exceptions.md).
Forcing the justification into prose is the point: the reason is the artifact,
not the suppression.

A good exception states which connection the work uses, what bounds the width,
and what would invalidate the argument. Two live examples:

| Site                                                               | Why it is exempt                                                         |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `src/infrastructure/database/schema/schema-initializer-execute.ts` | Dedicated connection, boot-only, config-bounded single catalog lookups.  |
| `src/application/use-cases/search/command-search.ts`               | Filesystem fan-out (markdown reads) — takes no pooled connection at all. |

---

## For whoever adds a fan-out

Three things hold:

**A wrapped boundary is still a boundary.** `src/infrastructure/database/repositories/**`
reaches Effect through a repository-scoped `wrap` helper — `makeDbWrap` →
`dbEffect` → `Effect.tryPromise` (`src/infrastructure/database/sql/db-effect.ts`).
`{ boundaries: ['wrap', 'dbEffect'] }` in
`eslint/concurrency.config.ts` tells the rule so. **A grep for the syntax of a boundary finds only
the sites that spell the boundary that way.** The shared-pool fan-outs of that layer state
`SHARED_POOL_FANOUT_CONCURRENCY` (defined alongside `makeDbWrap` in
`sql/db-effect.ts` — the module that defines the boundary also defines the width
you must state at it).

- **A dialect-specific argument is not a safety argument.** "`bun:sqlite` runs the
  statements synchronously, so this is effectively sequential" is true on SQLite and false on
  PostgreSQL, which is genuinely async and genuinely pooled. On a dual-dialect call
  site the argument must hold for **both** engines or it is not an argument.
- **Reducing count is not always available.** Collapsing the admin-search upsert into a
  multi-row `INSERT … VALUES (…), (…) … ON CONFLICT` — the
  [Part 3](#part-3--collapsing-a-bucket-grid-conditional-aggregation) move —
  would break it: `_admin_search_index` carries `unique(type, entity_id)` and the
  assembled rows contain duplicate keys (every table contributes
  `type: 'record'` with its own row `id`). One statement per row resolves that by
  last-write-wins; PostgreSQL rejects a single statement that proposes the same
  conflict key twice. **Bounding the width is always available; collapsing the
  count sometimes is not** — which is another reason width is the primary
  control.

**A stated `'unbounded'` on a request path is a review matter**: the lint accepts the statement, and
the reviewer asks what bounds the collection. The scope of the lint itself is in
[Why presentation is excluded, and what that costs](#why-presentation-is-excluded-and-what-that-costs).

---

## Review checklist

When reviewing a change that adds concurrency in the application or database
layers:

- [ ] Does every fan-out state a width? (`Promise.all` never does.)
- [ ] Which connection does it use — shared pool, a single `tx`, or a dedicated one?
- [ ] What is the widest the width can get, in a real deployment, on a real payload?
- [ ] Is it on a request path? If so, is there a cross-request gate as well?
- [ ] Is a timeout being relied on for pool protection? (It cannot do that.)
- [ ] If it bins by time, does it use `CASE WHEN` rather than dialect-specific date arithmetic?
- [ ] If it claims to collapse a fan-out, does a spec compare `X-Sovrium-Db-Queries` (present, not
      `NaN`) and `X-Sovrium-Db-Rows` at two row counts?
- [ ] If it is exempt, does the exception state connection, bound, and invalidation conditions?

---

## Related

- [`database-access-strategy.md`](./database-access-strategy.md) — which access path to use for which table
- [`error-handling-strategy.md`](./error-handling-strategy.md) — Effect typed errors and degradation
- [ADR-019: ESLint architectural exceptions](../decisions/019-eslint-architectural-exceptions.md) — the written-reason requirement
