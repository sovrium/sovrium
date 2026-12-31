# ADR 064: Outside Table Sources Behind One Port, on Bun's SQL Client, Dialled at the Judged Address

**Status**: Accepted. Question 2 (gRPC) is refused.
**Date**: 2026-11-12
**Decision Makers**: Architecture Review
**Related**: DEC-1538 (the product shape) · DEC-1343 · [ADR-053](./053-database-as-a-scoped-layer-carrying-its-dialect.md) · [ADR-054](./054-authorization-verdicts-as-application-use-cases.md) · [ADR-047](./047-e2e-architecture-in-process-binary-and-gated-ci.md) · [ADR-061](./061-parity-wave-1-runtime-dependency-intake.md) (D6's gRPC row is superseded here) · `docs/architecture/patterns/effect-conventions.md` (E3, E5, E6)

---

## Context

DEC-1538 makes an outside PostgreSQL, MySQL or MariaDB table a table source of the app, read and
written in place under the engine's permissions, with operator-declared statements as the only
SQL text from config. It asks where the source plugs into the records pipeline, how the dialect
writers are built, how the pool is scoped, how a judged address reaches Bun's SQL client while TLS
verifies the declared name, what the E2E harness is, and whether gRPC's two packages may enter.

What was verified:

- **Bun's SQL client** (`vendor/bun/src/js/internal/sql/options.ts`): adapters `postgres`,
  `sqlite`, `mysql`, `mariadb`; options `hostname`, `port`, `tls`, `max`, `idleTimeout`,
  `connectionTimeout`, `maxLifetime`, `prepare`. A query has `cancel()` (`query.ts`).
- **Dialling one address while verifying another name works.** `options.ts:862` sets
  `tls.serverName ||= tls.servername || hostname`: the name verified defaults to the dial target
  only when none is given. In the native layer the verify-full check matches
  `tls_config.server_name_bytes()`, never the dial host (`vendor/bun/src/sql_jsc/postgres/PostgresSQLConnection.rs`
  `native_identity_hostname`, lines 669 to 674 and 711 to 718; the same in
  `mysql/MySQLConnection.rs` lines 317 to 328). The PostgreSQL cancel request dials the connected
  PEER's address, never the name again (`PostgresSQLConnection.rs` around line 1493: "its name can
  resolve to another server by now"). The same model was measured for `node:tls` under Bun 1.4.4:
  `tls.connect({ host: '127.0.0.1', servername: 'ldap.test', ca })` against a certificate for
  `ldap.test` verifies; `servername: 'evil.test'` is refused; no servername is refused for the IP.
- **The outbound check** exists for sockets: `judgeTransferAddress`
  (`src/infrastructure/connections/file-transfer-address.ts`) resolves once, judges every address
  with `src/domain/kernel/url/outbound-host-class.ts` (IPv4-mapped, NAT64 well-known and
  local-use, 6to4, Teredo and the rest), honours `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, and
  returns the address to dial.
- **The records pipeline** reaches the engine's database through `TableRepository`
  (`src/application/ports/repositories/tables/table-repository.ts`) and friends; filters already
  travel as a dialect-neutral tree (`QueryFilterNode` in `query-filter.ts`).
- **gRPC packages**: `@grpc/grpc-js` 1.14.7 (Apache-2.0, 2.57 MB) hard-depends on
  `@grpc/proto-loader` ^0.8.0, which depends on `protobufjs` ^7.5.5, `yargs`, `long` and
  `lodash.camelcase`. `protobufjs` builds its encoders by code generation:
  `@protobufjs/codegen/index.js` lines 52 and 54 call `Function(source)` on text assembled from
  the loaded schema. All are already in the development tree through `testcontainers`.

## Decision

### D1 — One port: `TableSource`, fed an authorised query it cannot build itself

A port `TableSource` in `src/application/ports/repositories/tables/` declares the operations the
records use-cases need (list with keyset paging, get, count, create, update, delete), each taking
a **`AuthorisedQuery`**: the filter tree, sort, cursor and projection after the table's role
permissions, field rules and row rules have been compiled into it by the application layer. The
type is branded and constructed only by the permission compiler, so no adapter and no caller can
hand a source a query that skipped it. The port never sees a role or a session.

Two adapters: the engine's own database (today's repositories, unchanged behind it) and the
outside SQL source. The use-cases address "a table" through the port; there is one permission
pipeline ([ADR-054](./054-authorization-verdicts-as-application-use-cases.md)'s verdicts), which is
what DEC-1538 point 4 requires. Refusing 404 before any outside call is the use-case's, not the
adapter's.

Placement: the port as above; the adapter, the pools and the dialect writers in
`src/infrastructure/connections/sql-source/`; the declared-statement lexer (D5) in
`src/domain/kernel/sql/` (feature-free, pure).

### D2 — Dialect writers: Drizzle renders, Bun executes

The writers build each statement with Drizzle's `sql` template, `sql.identifier()` for every
schema, table and column name (names come only from the decoded config, already checked against
the identifier pattern), values always as parameters; then render it with Drizzle's PostgreSQL or
MySQL dialect (`sqlToQuery`) into text plus parameters, and execute that on Bun's client
(`unsafe(text, params)`). Drizzle contributes quoting and placeholder numbering, which the engine's
own path already trusts; no Drizzle driver and no Drizzle table object is built for an outside
table (its columns exist only at run time). `WHERE` (from the filter tree), `ORDER BY` and keyset
paging (`(a, b) > ($1, $2)` on PostgreSQL, the expanded `OR` form on MySQL and MariaDB,
whose planners are not relied on to use an index for a row comparison; `EXTDB-1` measures both) are the writers' whole surface.

### D3 — A scoped pool per connection

Each `postgres` or `mysql` connection is a pool built in a `Layer.effect` whose body acquires a
`Bun.SQL` instance with `Effect.acquireRelease` (standing rule E3), keyed by connection name in a
map of scoped resources: built lazily on first use, closed on shutdown, and rebuilt on a config
reload only when that connection's declaration changed (in-flight statements finish on the old
pool). Limits from the declaration: `max` (default 5), `idleTimeout` (30 s), `connectionTimeout`
(10 s) and `maxLifetime` (10 minutes, not configurable), so connections are recycled. A
background health check (`SELECT 1` every 30 s while the source is marked unavailable) restores a
source that was down at boot.

### D4 — The judged address is dialled; TLS verifies the declared name

The pool is built with `hostname` set to the address `judgeTransferAddress` returned (generalised
to `judgeSocketAddress` in `src/infrastructure/egress/` in `EXTDB-1`, since four socket kinds now
need it) and `tls: { servername: <declared host>, rejectUnauthorized: true, ca? }` with the
`verify-full` mode. The name is resolved exactly once per pool build; Bun's client is never handed
a name it could resolve again. A pool rebuild (reload, `maxLifetime` recycling the whole pool on
a fixed schedule, or recovery after unavailability) resolves and judges afresh. `tls: disable` is
accepted only for a host the operator lists as private, as DEC-1538 point 1 states.

### D5 — Declared statements: verified by a lexer, refused again by the database

"Single statement" and "no DDL" are verified in three independent layers, none of them a keyword
regex:

1. **At validate, a SQL lexer** (`src/domain/kernel/sql/declared-statement.ts`) that understands
   string literals, quoted identifiers, PostgreSQL dollar quoting, MySQL backticks, comments and
   `:name` placeholders. It refuses: more than one statement (a `;` outside literals, other than one
   trailing); any comment; a placeholder inside a literal; a statement whose **verb** is not
   allowed for its mode (`read`: `SELECT`, or `WITH … SELECT` whose common table expressions are
   themselves `SELECT`; `write`: `INSERT`, `UPDATE`, `DELETE`, optionally behind `WITH`); and, in
   any position, `INTO OUTFILE`, `INTO DUMPFILE`, `LOAD DATA` and `COPY`.
2. **At run time, through prepared execution.** Every declared statement runs as a prepared
   statement with bound parameters. PostgreSQL's extended protocol refuses a prepared statement
   holding several commands, and MySQL's binary protocol does the same; multi-statement mode is
   never enabled.
3. **For reads, inside a read-only transaction** (`BEGIN READ ONLY` / `START TRANSACTION READ
ONLY`), so a write that passed both checks fails at the database.

**Amendment required (DEC-1538 point 3).** Its list bans the words `SET` and `DO` among the data
definition and privilege words. Banned as words, they refuse every `UPDATE … SET` and every
`INSERT … ON CONFLICT DO UPDATE`. The ban is on the statement's verb (D5.1), which is what the list
means. Second, a `SELECT` can still have effects through functions (`pg_read_file`, `nextval`,
`dblink`); the read-only transaction and the least-privileged database user that DEC-1538 point 4
asks for are the fences there, and the documentation must say so.

### D6 — Timeouts, limits, errors

- **Statement timeout per transaction**: `SET LOCAL statement_timeout` on PostgreSQL;
  `SET STATEMENT max_statement_time = … FOR …` on MariaDB; `max_execution_time` on MySQL, which
  bounds `SELECT` only (MySQL has no server-side bound for a write). **Amendment required
  (DEC-1538 point 4)**: on MySQL a write's only bound is the aborting timeout below.
- **Aborting timeout** on every call (`withFetchTimeout`'s rule for sockets, standing rule E6): each
  operation runs on a reserved connection (`reserve()`); on timeout the query is cancelled
  (`cancel()`, a PostgreSQL cancel request to the connected peer) and the reserved connection is
  closed, never returned to the pool.
- **Rows**: engine-built lists read `LIMIT page + 1`; a declared read is wrapped as
  `SELECT * FROM (<statement>) AS q LIMIT <maxRows + 1>`, so the database stops, and
  `maxRows + 1` rows means "refused, over the limit". Bytes: a row over 1 MB and a result over
  64 MB are refused after decoding; Bun's client buffers a whole result, which the row limit bounds.
- **Errors**: the adapter maps every outside failure at the port boundary (`Effect.tryPromise` with a
  typed `catch`) to a closed union, `SourceUnavailable | SourceTimedOut | SourceRefusedStatement`,
  carrying the cause for the log and no message for the client; `sanitizeError` answers
  "source unavailable". The outside database's text never crosses the port.

### D7 — Two outside databases in the E2E harness

- **PostgreSQL**: a second `postgres:16-alpine` container with TLS on, its certificate for
  `outside-db.test` signed by a CA the fixture generates; the spec dials it by IP and declares the
  host as `outside-db.test`, which proves D4 on every run. A restricted role owns only the mapped
  tables.
- **MySQL 8.4 and MariaDB 11.4**: one container each, because the timeout syntaxes differ (D6).
- **Lifecycle**: testcontainers with reuse, started lazily by a fixture in `specs/fixtures/` the
  first time an `EXTDB` spec asks for it in a worker, never by the global setup; a shard with no such
  spec starts none. Ports come from the container; the spec passes them to the app as `$env` values
  and lists `127.0.0.1:<port>` in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, which exercises the
  private-host lift too.
- **`SOVRIUM_E2E_BINARY`**: unchanged; the compiled binary carries Bun's SQL client.
- **CI cost**: if the three containers add more than 90 seconds to a shard, MariaDB moves to the
  nightly run and MySQL stays.

### D8 — gRPC: refused for now

`@grpc/grpc-js` and `@grpc/proto-loader` are refused as runtime dependencies. Loading a `.proto`
file from config through `protobufjs` is a **code-execution surface**: encoders are generated with
`Function(source)` from text built out of the schema. It is also a file-read surface (a `.proto`
`import` names another file). The surface, the package weight
(`protobufjs`, `yargs`, `long`, `lodash.camelcase` and the client) and an HTTP/2 client path that
nothing else in the engine exercises do not pay. GraphQL is unaffected.

**Reopen** with an in-house design and no dependency: a `.proto` parser that reads one file inside
the project directory (imports resolved inside it only), an interpreted wire encoder and decoder
(no code generation), and unary calls over `node:http2`, proved by a smoke through the compiled
binary. That is a sizing question for a later `EXTDB-4` slice, not an intake.

### D9 — The other refusals, confirmed

| Package   | Confirmed refusal                                                                                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kafkajs` | unreleased since 2023-02 and its maintainers stepped back (ADR-061 D6); DEC-1538 goes through the Kafka REST proxy over HTTP, which needs no client |
| `tedious` | 2.94 MB and nine dependencies for one kind of source                                                                                                |
| `mongodb` | 3.54 MB; a document store does not fit a table source whose filters compile to SQL                                                                  |

## Gates

| Gate                                                                                                                                    | Enforces                                                                                                   | Exists?       | Built in             |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------- | -------------------- |
| The `AuthorisedQuery` brand                                                                                                             | D1: no query reaches a source without the permission compiler                                              | must be built | `EXTDB-1`            |
| ESLint: `new SQL(`/`Bun.SQL` allowed only in `src/infrastructure/connections/sql-source/**` and the engine's own database layer         | D3, D4: no second, unguarded pool                                                                          | must be built | `EXTDB-1`            |
| `Outbound Socket Census` (unit census beside `outbound-request-census.test.ts`)                                                         | D4: every socket dial (Bun SQL, `ssh2`, `basic-ftp`, `ldapts`) takes its address from `judgeSocketAddress` | must be built | `EXTDB-1`            |
| `Row-Level Door Census`                                                                                                                 | an outside table's doors import the same row-level gate, so they need registry rows                        | exists        | `EXTDB-1`            |
| Lexer unit tests with an adversarial corpus (stacked statements in literals, dollar quotes, nested comments, CTE writes)                | D5.1                                                                                                       | must be built | `EXTDB-2`            |
| E2E: TLS by IP with a name, statement refused by the database after a lexer bypass is simulated, outside error text never in a response | D4, D5.2, D6                                                                                               | must be built | `EXTDB-1`, `EXTDB-2` |

## Intake

None. Bun's SQL client is part of the runtime; Drizzle is already pinned. No package enters.

## Consequences

- The records use-cases are rewritten against a port; the engine's own repositories become its
  first adapter, a refactor `EXTDB-1` carries (or `codebase-refactor-auditor` lands first, if the
  router splits it).
- `judgeTransferAddress` becomes `judgeSocketAddress` with four callers.
- Three more containers in E2E, started only by the specs that need them.

## Alternatives refused

- **A second pipeline for outside tables** and **PostgreSQL foreign data wrappers**: refused by the
  product owner, for the reasons DEC-1538 records; confirmed.
- **Drizzle drivers for outside databases**: a Drizzle driver wants a table object with typed
  columns; outside columns are known only at run time.
- **Hand-built SQL text without Drizzle's renderer**: a second quoting implementation.
- **Handing Bun's client the declared name and judging separately**: a second resolution between
  the judgement and the dial is the rebinding the check exists to prevent.
- **A keyword regex for statements**: refuses legitimate updates and misses literals.

## Order of the first slice

The port and the brand come first, with the own-database adapter behind it, then
`judgeSocketAddress`, the pool layer, the PostgreSQL writer and the harness container with TLS; the
MySQL and MariaDB writers come last. The criteria are DEC-1538's, as D5, D6 and D7 amend them.

## Review

**Review date**: 2027-05-12, or when a gRPC design is proposed, whichever comes first.
