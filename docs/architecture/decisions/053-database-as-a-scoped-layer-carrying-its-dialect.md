# ADR 053: The database is a scoped `Layer.effect` carrying its resolved `Dialect`

**Status**: Accepted
**Date**: 2026-10-29
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-030 — Drizzle v1](./030-drizzle-v1-migration-folders.md) (the dual-dialect migrations this ADR leaves alone) · [effect-conventions.md](../patterns/effect-conventions.md) E3 (a resource with a lifetime is a scoped layer) · `src/infrastructure/database/drizzle/{db-bun.ts,layer.ts,dialect-schema.ts,transaction-body-guard.ts}` · `src/infrastructure/server/domain-runtime.ts`

---

## Context

The database connection is a module singleton, not a scoped layer (audit findings F-I1, F-I13,
F-I2, F-P6; counts re-measured 2026-10-29):

- `db-bun.ts` memoises the client in module `let`s and exports `db` as a `Proxy` that builds the
  pool on first property access. `layer.ts:34` is `DatabaseLive = Layer.succeed(Database, db)`, so
  the `Database` tag exists but owns no lifetime: the pool closes only through a test hook or
  process exit, and nothing ties it to a `ServerInstance`.
- **158 files import the `db` proxy directly.** In `database/repositories/`, **50** repository Lives
  are `Layer.succeed` over it; one reads the `Database` tag.
- The dialect is re-derived everywhere, by three mechanisms: `isSqliteRuntime()` (re-parses
  `DATABASE_URL` through `Schema.decodeSync` on every call, **247 references**, including per value
  inside a literal encoder), a memoised `CACHED_DIALECT` in `dialect-schema.ts`, and
  `currentDialect()`. 95 infrastructure files branch on it inline; **7 HTTP handlers** read
  `isSqliteRuntime` themselves (`tables/batch-routes.ts`, `record-write-handlers.ts`,
  `record-import-handlers.ts`, `record-update-handler.ts`, `forms/access-link-handlers.ts`,
  `mcp/write-calls.ts`, `agents/chat-write-gate.ts`), so the use-case under them does not own its
  own SQLite limitation.
- The SQLite client is typed as the PostgreSQL one (`DrizzleDB = ReturnType<typeof drizzlePg>`),
  and about 26 of the 37 `as unknown as` casts in infrastructure exist to keep that claim.

Consequences that ship today: a repository cannot be given another connection (a per-test
database, a replica) except through an env-var-and-reset dance; in-process E2E boots many servers
in one process against one pool; and a PostgreSQL-only member called on a SQLite path compiles.

## Decision

### D1 — `DatabaseLive` acquires and releases

`DatabaseLive = Layer.effect(Database, Effect.acquireRelease(buildClient, close))`, provided
**once**, in `domain-runtime.ts`, under the `ServerInstance` scope. `Layer.effect` is Effect 4's
scoped constructor (there is no `Layer.scoped`). The three module memos — the client cache,
`CACHED_DIALECT`, the sqlite-vec load — fold into the layer's acquire.

### D2 — The service carries the resolved `Dialect`

The `Database` service is `{ client, dialect: Dialect }` with
`Dialect = { kind: 'postgres' | 'sqlite', sql: DialectSqlStrategy }`. `DialectSqlStrategy` is grown
from `src/infrastructure/database/sql/dialect-sql-helpers.ts` into one object of the per-dialect
operations callers branch for today, so a caller asks the strategy to DO the thing instead of
asking "am I SQLite?". The dialect is resolved once, at acquire, from the decoded process
environment.

### D3 — Repositories read the tag

Repository Lives become `Layer.effect(XRepository, Effect.gen(function* () { const database =
yield* Database; … }))`. They never import the proxy. A handler never reads the dialect: a
dialect-dependent behaviour moves into the use-case or the repository under it, reading
`Dialect` from the service — which absorbs the 7 handler-side `isSqliteRuntime` reads.

### D4 — Typing follows (after D1–D3)

`client` is typed `PortableDb` — the query-builder subset both drivers implement plus one
`executeRaw` seam — with `getPgDb()` the only door to PostgreSQL-only members, and
`resolveDialectSchema<P, S extends Compatible<P>>` so a column mismatch fails the typecheck. This
step lands last, in its own batches: it surfaces real PostgreSQL-only calls on SQLite paths, which
is its purpose.

## Migration order

The layer first (D1, D2), then the repositories one domain at a time, leaves of the import graph
first, then the remaining direct importers (CLI commands, storage, auth hooks, sweeps) through a port
or a use-case that already reads the tag, then D4. While importers remain, `export const db` forwards
to the client the running `Database` layer acquired and throws a named error with no runtime alive, so
nothing opens a second connection. `Database Proxy Census` counts what is left.

## Consequences

- **Positive**: one owner for the pool's lifetime; per-test and per-instance databases become a
  layer swap; a dialect is decided once and carried; the handlers lose their dialect knowledge.
- **Negative**: every repository Live changes shape, in batches; the forwarding proxy is a second
  spelling for the duration of the migration.
- **Risk**: boot order. The pool must exist before the migrator, the auth adapter and the first
  request, and close after the last; the in-process E2E suite (many boots per process) is the
  harness that proves it.

## Alternatives considered

- **Keep the proxy, add a `reset` per server.** Leaves the lifetime implicit and the dialect
  re-derived; fixes neither finding.
- **A `DatabaseCapabilities` service separate from `Database`**. Rejected as a
  second tag for one resolved fact: the dialect is a property of the connection, and carrying it on
  the same service is what makes "which dialect am I on?" impossible to answer inconsistently.

---

## Amendments

### A1 (2026-10-30) — As built

The shape of D1–D4 landed; four details differ from the text above, which stays as the record of
what was proposed.

- **The client is leased, not stored in the layer.** `DatabaseLive`'s acquire takes a lease
  (`drizzle/database-lease.ts`); its release closes the client once no other server holds it. A
  client the boot's earlier steps already built is adopted rather than duplicated, because boot
  reads the database before a server runtime exists. The client memo therefore stays in
  `db-bun.ts`, and a leased client that outlives its server refuses a read with
  `DatabaseReleasedError` instead of reopening a pool.
- **The shim is `DatabaseUnownedLive` / `unownedDatabase()`, and it stays.** The `db` proxy described
  under "The shim kept during migration" is gone, with `isSqliteRuntime()`. What replaced it is a
  second, permanent `Database`: a plain forwarder for the work no server's runtime holds (boot
  steps, a CLI verb, a build). It **builds a client when no layer is alive**, where this ADR
  specified a named error, because for those callers building the client is the correct behaviour.
  It closes nothing and opens no second pool, since it forwards to the same memo. A site using it
  beside a live runtime would have none of the lease's protection, so none does: the seven that
  did now read their runtime's `Database` (W7-A14).
- **`PortableDb` lives in `drizzle/portable-db.ts`, and raw SQL is not one of its members.** It
  replaced `DrizzleDB`. D4's "one `executeRaw` seam" is a function, `executeRawOn(dialect, runner,
query)` in `sql/dialect-execute.ts`: `execute` and `all` are optional on the type, so calling
  either directly fails the typecheck.
- **The census holds more than it was specified to.** `Database Proxy Census` also freezes the set
  of files composing the unowned database, each marked `no-server` or `beside-server`, and
  refuses presentation, application and domain outright. The `beside-server` set is drained; the
  kind stays so that a new row has to state why it cannot read its server's `Database`.
