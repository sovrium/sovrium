# ADR 070: The Read-Set Cache and the Identity Stamp

**Status**: Accepted
**Date**: 2026-11-26 · amended 2026-12-23 (D3 and D8: the caller's organisation in the fingerprint, `auth.member` a stamp source; ADR-185) · amended 2026-12-16 (D11: a late heartbeat is not a lost notice; a held answer waits briefly for the listener's next proof; DEC-1863, built) · amended 2026-12-11 (as built: a signed-in reader's own records reads kept, a page's reader resolved through the stamp, a page's late answer handed over; DEC-1783, DEC-1780 A7) · amended 2026-12-08 (single-flight is not caching, from ADR-073) · amended 2026-11-26 (D11, writes from another process, from DEC-1676; D5, D9 and D10 amended with it) · amended 2026-11-28 (the switch-on: D4, D9, D10, D11, the threat model, the gates and the as-built section, from DEC-1676 Amendments A4, A5 and A6, DEC-1671 Amendment A1 and DEC-1684)
**Decision Makers**: Architecture Review
**Related**: [ADR-067](./067-engine-owns-data-loading-page-data-plan.md) (the read side; this record is the `ReadSetCache` its D3 names) · [ADR-068](./068-write-refresh-contract-and-engine-navigation.md) D3 (the write generation and the generation floor) · [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) (no cache key enters the schema) · [ADR-054](./054-authorization-verdicts-as-application-use-cases.md) (the one authorisation evaluator) · [ADR-065](./065-process-roles-and-the-durable-run-queue.md) D5 (`pg_notify` across processes) · [ADR-064](./064-outside-table-sources-behind-one-port.md) (outside table sources) · [ADR-039](./039-config-stability-on-0x.md) D2o (SQL views) · [ADR-023](./023-performance-first-default-ecoconception-opt-in.md) D3 (win-win behaviour carries no switch) · DEC-1666 (the reader's access revoked on her next request; the statement bound) · DEC-1676 (what a reader is promised when another process writes; D11) · `docs/architecture/patterns/page-data-plan.md` · `docs/infrastructure/framework/better-auth.md` · `.claude/rules/data-loading.md`

> **How paths are written here.** A path starting with `src/` or `scripts/` exists today. A path
> written WITHOUT that prefix (`application/ports/services/read-set-cache.ts`) is planned: it is
> the home this record assigns, and it does not exist until its wave lands.

---

## Context

ADR-067 moves every page read into one plan run as the caller. Two costs remain after it, and
both are the same question asked again with the same answer.

- **The answer.** A dashboard's aggregates, a read model's output and a page's plan answers are
  recomputed on every request, though most requests follow no write. Signed-in pages are never
  cached today: the page cache (`src/application/ports/services/page-cache.ts`) answers
  anonymous requests only.
- **The caller.** Every records read resolves who is asking from scratch. GitHub #942 measured
  about 13 statements per record call, 12 of them identical, before DEC-1637 cut that once per
  automation run. A plain records request still pays it.

Caching either one is only sound if a stale answer can never reach a reader it was not computed
for, and if a revoked grant takes effect at once. Grants are the hard part: they live in tables
the change feed never announces.

### What the code does today (verified 2026-11-26)

- **The caller is resolved by Better Auth, then re-read by Sovrium.**
  `src/infrastructure/server/hono-auth-context.ts` calls Better Auth's `api.getSession`, which
  reads `auth.session` and `auth.user`. Sovrium configures neither `session.cookieCache` nor a
  secondary storage (`src/infrastructure/auth/better-auth/avatar-profile-store.ts` states it), so
  a session deleted in the database is refused on the next request. The groups and, when the app
  declares them, the account attributes are then read again per request.
- **The JWT plugin reads `auth.jwks` on every session lookup.** Better Auth's `jwt` plugin
  (installed by `src/infrastructure/auth/better-auth/plugins/oauth-server.ts`) registers an
  `after` hook on `/get-session` that signs a token for the `set-auth-jwt` header, and signing reads
  the key from `auth.jwks`. That is a third identity statement on every records request, beside the
  session and the account row.
- **What identity costs today, measured** (DEC-1666, 2026-11-26, PostgreSQL and SQLite
  alike, statement-count header): a signed-in member's repeat read of one record issues **6**
  statements and a page of a table's records **7**. Five of them only say who she is: the session,
  the account row, the signing key, the role read a second time, and the groups.
- **A ban is a fact of the account.** `banned` and `ban_expires` are read by
  `isActiveUser` (`auth-repository-live.ts`), which `loadCallerIdentity` consults (automation
  runs, and the gates that judge an account named by id, such as a view feed's `readAs`), and by
  the API-key plugin (`src/infrastructure/auth/better-auth/plugins/api-key.ts`). `banUser` deletes
  the account's sessions. D8 puts the ban on the session read itself (DEC-1666).
- **What the evaluator reads about the caller** (`loadCallerIdentity` in
  `src/application/use-cases/tables/permissions/caller-write-authority.ts`,
  `loadCurrentUserContext` in `row-level-enforcement.ts`, `user-groups.ts`), through
  `src/infrastructure/database/repositories/auth/auth-repository-live.ts`,
  `user-contact-repository-live.ts` and `data-source-repository-live.ts`:

  | Fact                                            | Table                                                 | Owner                                      |
  | ----------------------------------------------- | ----------------------------------------------------- | ------------------------------------------ |
  | Account role                                    | `auth.user.role` (Better Auth admin plugin)           | Better Auth                                |
  | Ban in force                                    | `auth.user.banned`, `auth.user.ban_expires`           | Better Auth                                |
  | Email, account attributes                       | `auth.user.email`, `auth.user.attributes`             | Better Auth (attributes: a Sovrium column) |
  | Groups                                          | `auth.team`, `auth.team_member` (Better Auth teams)   | Better Auth                                |
  | Assignment roles and assigned record ids        | `system.user_access` (`system_user_access` on SQLite) | Sovrium                                    |
  | Relationship-rule lookups (`withChainMatches`)  | the app's own tables                                  | the app; announced by the change feed      |
  | The roles, their ladder, table and field grants | the decoded config                                    | the config                                 |

  SQLite has no schemas, so each `auth.x` above is `auth_x` there.

- **The change feed** (`src/application/ports/services/record-change-feed.ts`) announces
  committed writes to the app's tables. It does not see `auth.*` or `system.user_access`.
  `Change Feed Write Coverage` (`scripts/drift/check-change-feed-write-coverage.ts`) lists
  app-table writers outside the announcing primitive; it is enforcing
  (read the count off its census line).
- **Realtime re-checks grants periodically** (`src/infrastructure/realtime/recheck-sweep.ts`): it
  is a sweep, not a notice, so nothing event-driven exists to invalidate a grant.
- **Cross-process notice** exists for realtime and cache invalidation in shared mode: `pg_notify`
  on one channel after commit (ADR-065 D5, `src/infrastructure/database/pg-notify-listener.ts`).
- **The only stored checksum covers the tables only**: `generateSchemaChecksum`
  (`src/infrastructure/database/schema/migration-audit-trail.ts`) hashes the schema snapshot's
  tables for migrations, not the pages, roles or grants.

## Decision

### D1 — What is cached

The read-set cache holds **answers**, never pages: plan answers (ADR-067 D3), aggregates, and
read-model answers. Signed-in HTML is not cached; the page is rendered from cached
answers. The anonymous page cache stays as it is.

> **As built, narrower than this design** (2026-11-28, then 2026-12-11): what is kept, and for
> whom, is the "As built" sections below. In one line: a table's figures for anyone but a key
> limited to some records, and the records reads of a signed-in reader carried by her page or by her
> browser's one session cookie; never a read-model or system-source answer, never a key's, a token's
> or a visitor's records read.

It is a port, `application/ports/services/read-set-cache.ts` (`ReadSetCache`), with one Live
layer, `infrastructure/server/cache/read-set-cache-live.ts`, built as a `Layer.effect` that
acquires with `Effect.acquireRelease` (E3). It is in memory, per process.

### D2 — The key

```text
key = plan read key            the compiled read: table, filter, sort, window, aggregate, params
    + read set                 the tables the read names plus their schema closure (D4)
    + permission fingerprint   who it was computed for (D3)
    + config checksum          a digest of the whole decoded app, computed once per config load
    + write generations        the generation of every table in the read set (D5)
```

A lookup computes the first four, reads the current generation of each table in the entry's
read set, and hits only if every one equals the stored value. The config checksum is a digest of
the whole decoded app, not the migration checksum, which covers tables only: a changed role, grant,
page or read model must miss.

### D3 — The permission fingerprint, computed on every request by the one evaluator

The fingerprint is a digest of everything the evaluator (ADR-054) reads about the caller and
everything a row rule may compare: account role, group names, assignment roles, the assignments
of every scope table the app's rules name, every `$currentUser` attribute a rule references
(email, `attributes.*`), whether the role is unrestricted, whether the caller is signed out, the
read passwords a visitor unlocked, and the active language. It is computed **on every request**,
by the evaluator, in `application/use-cases/tables/permissions/permission-fingerprint.ts`. There
is no other place that builds it and no cached copy of it outside the identity memo (D8).

So a caller whose grant was revoked computes a different fingerprint and misses at once. Nothing
has to flush.

> **Amended 2026-12-23** ([ADR-185](./185-customer-organisations-on-better-auth.md) D6; built with its identity wave). In an app that declares
> customer organisations, the fingerprint also carries the **active organisation's id** and the
> caller's **organisation role**. Both stay in the form that leaves the account out, so two people of
> one role may share an answer inside an organisation and never across two. An app without
> organisations computes the fingerprint it computes today.

A row rule whose result depends on something outside the fingerprint (the clock, or a value the
fingerprint does not carry) makes its answer **not cacheable** (D6). A relationship-rule lookup
reads the app's own tables: those tables are in the answer's read set (D4), so a write to them
moves a generation and the entry misses.

### D4 — The read set is computed from the schema, not observed

> **Amended 2026-11-27 and 2026-11-28** (DEC-1679 A2 point 3, DEC-1671 Amendment A1 point 15). As
> first written, this decision recorded the tables at the repository layer while the answer was
> computed, behind a scoped recorder. No recorder was built, and none is to be added.

The read set of an answer is **the tables the read names plus their schema closure**, computed
from the decoded config alone: a table joins the set as soon as the definition of a table already
in it names it anywhere (a field, a row rule, a view), or holds a relationship that a lookup, a
rollup or a count of that table reads backwards, followed transitively. An answer is therefore
read again when any table its tables' definitions name is written, whether or not this answer
used it: wider than what one read uses, never narrower.

The invariant every kept answer is audited against: **a write that changes any value an answer
carries advances the generation of at least one table of its read set.** An answer whose read set
cannot be made to satisfy it is not kept (D6).

A declared list (a read model's `reads:`) names only the tables its code names; it is
checked against those, and the read set is their closure. An author never lists a table reached
only through a lookup, a rollup or a label.

### D5 — Invalidation

| Event                                                              | Effect                                                                                                                                                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A committed write to an app table                                  | its write generation is bumped after commit, before the response and before the change event (ADR-068 D3); every entry whose read set holds the table misses                     |
| A config reload                                                    | the config checksum changes; every entry misses                                                                                                                                  |
| A migration, a boot                                                | the cache is in memory and starts empty                                                                                                                                          |
| The TTL ceiling                                                    | every entry expires five minutes after it was computed, whatever happened                                                                                                        |
| Another process committed (D11)                                    | SQLite: the next lookup sees `PRAGMA data_version` move and every table's generation moves. PostgreSQL: the notice names the tables, or every table                              |
| The PostgreSQL notice listener is down or has just come back (D11) | while down, no kept answer is served or stored; on its return every table's generation moves, but only after a lost notice (D11): a heartbeat that was merely late moves nothing |
| Another server is heard on the same PostgreSQL database (D10)      | every table's generation moves each time one is heard; nothing is served or stored until none was heard for a whole trust window                                                 |

The ceiling is a backstop for writers neither the change feed nor D11 can see (an operator's SQL
client on PostgreSQL, a load with triggers off). It
is a constant in code, five minutes, with no environment variable. It is **not** the bound for the
engine's own commands: DEC-1676 point 5 refused that, and D11 meets it.

Write generations live in `src/infrastructure/server/cache/write-generations.ts`, bumped from the
change feed through the `RecordChangeFeed` port, never by a second write hook. As built
it holds one counter per table per process; D11 states the change the cache needed (one process clock and a whole-database bump), which is built.

### D6 — Never cached

- Answers from an outside table source (ADR-064): its writes never reach the feed.
- SQL query views (ADR-039 D2o): what they read is not in the schema, so no closure covers it.
- **An automation bound as a page's system source, whatever its run did** (corrected 2026-11-26,
  DEC-1671 point 2). Its run is called on every render, as before the cache: an existing criterion
  (`APP-PAGES-SYSTEM-ROWS-TEMPLATE-010`) requires a system source to run afresh on every render,
  its run history counts each call, and its answer may come from anything (a webhook response, a
  code step, the clock). Nothing of a system source is kept. Only declarative read
  models may be kept, under their own record; even then a run that made any action other
  than a record read (a write, `http`, an AI call) is never kept.
- An answer that depends on the clock (`$now`, a date-relative filter, a row rule reading the
  clock).
- Anything read from `auth.*` or `system.user_access`, and session data. These are inputs to the
  fingerprint, never cached answers.
- Signed-in HTML.

An **unreadable** answer is cached as what the reader is given, a 404, under her fingerprint, so a
hit and a miss answer the same thing and the cache adds no existence oracle (S1).

**What can be observed of a hit** (DEC-1671 point 4). An administrator's page answer, or any
signed-in page answer when the operator sets `SOVRIUM_SERVER_TIMING=detail`, carries one
`Server-Timing` detail entry per answer served from memory: `cache;desc="hit <table>"`. A member's
coarse phases say nothing about hits, and a visitor's answer carries no `Server-Timing` at all
(ADR-067 D11). A hit is otherwise invisible: the same status, body and headers as the live read.
A response header announcing a hit to every caller was refused as a side channel on other
readers' activity.

**What a refusal shows** (recorded 2026-11-26). Refusing a table the caller may not read and
answering a table that does not exist give the same status, body and headers, which the specs hold
(`API-TABLES-BATCH-READS-005` compares a batch's refusal with its GET's). The statement count is
visible only through the test seam (`SOVRIUM_DB_QUERY_HEADER`, off by default, and off it must
stay: `specs/records-api/query-cost.spec.ts` states why). The cache treats the two alike (DEC-1671
point 8): a kept refusal and a kept missing-table answer cost the same lookup, and neither is
stored in a way the other is not.

### D7 — Memory: a fixed 32 MB per process

The budget is **32 MB per process**, a constant (founder ruling, 2026-11-24): no environment
variable unless a measurement shows the need, which would amend this record. Entries are weighed
by their serialised size and evicted least recently used. An answer larger than a quarter of the
budget is not stored. The cache is on by default (D10), with no switch (ADR-023 D3).

### D8 — The identity stamp: the caller resolved once, revoked at once

A memo of the caller is unsafe if it is invalidated by events: grants live in tables the change
feed never sees, and realtime's re-check is a periodic sweep. So the memo is keyed by a value the
database itself maintains.

- **The binding condition, on both engines.** A reader's single statement that reads the stamp
  sees either the stamp from before a covered write together with the rows from before it, or the
  stamp from after it together with the rows from after it; never the new stamp with the old rows.
  The second half follows from it: every identity input the memo stores under a stamp is read in
  that statement or in a later one of the same request, never before it, so an input can only be
  newer than its stamp (a spurious miss next time), never older (a stale hit). A rolled-back write
  leaves the stamp where it was.
- **The stamp, per engine** (amended 2026-11-26, by experiment; evidence below). On
  **PostgreSQL** one row, `system.identity_stamp` (`id = 1`), holding a counter, moved by
  **deferred constraint triggers** (`CREATE CONSTRAINT TRIGGER … DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW`): the bump runs at commit, after every statement of the writing transaction, and
  at most once per transaction (a transaction-local marker keyed by the transaction id). The row
  update becomes visible in the same commit as the write it records (MVCC), so the condition holds
  by construction. Because the stamp row is locked only at commit, it is always the LAST lock a
  writer takes and is held only for the commit itself: data rows first, stamp row last, one lock
  order for every writer. On **SQLite** one row, `system_identity_stamp`, holding a counter,
  moved by ordinary row triggers inside the statement: SQLite admits one writer at a time to the
  whole database, so the row costs no lock nobody already holds, no deadlock is possible, and a
  reader sees a transaction's writes and its stamp together at commit.
- **What the PostgreSQL design was measured against** (PostgreSQL 16, two and eight connections,
  2026-11-26; the commit-time window widened to one second by a `pg_sleep` in the trigger so a
  reader could land in it):

  | Design                                                            | Reader in the commit window        | Sign-out beside an account update | Rolled-back write | 100-row bulk insert                              | Concurrent writers at READ COMMITTED                      | At REPEATABLE READ / SERIALIZABLE                            |
  | ----------------------------------------------------------------- | ---------------------------------- | --------------------------------- | ----------------- | ------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------ |
  | Counter row, row trigger inside the statement (first build)       | safe                               | **`deadlock detected`**           | stamp unchanged   | 100 bumps; 10k rows 520 ms                       | the second writer waits for the first's whole transaction | the second fails at its write (`could not serialize access`) |
  | (A) sequence, `nextval` in a deferred trigger at commit           | **stale: new stamp, old identity** | none                              | stamp unchanged   | 1 bump                                           | no wait                                                   | no failure                                                   |
  | (B) counter row, deferred trigger at commit, once per transaction | safe: old stamp, old identity      | none                              | stamp unchanged   | 1 bump; 100k rows 143 ms (99 ms with no trigger) | no wait; the stamp row is held only for the commit        | the second fails at `COMMIT` (`could not serialize access`)  |

  (A) is refused: `nextval` is visible to every session at once and is never rolled back, and the
  commit becomes visible only after the deferred triggers have run and the commit record is
  flushed. That window is short but it is not zero, and a reader that lands in it memoises the old
  identity under the new stamp until the five-minute ceiling. (B) is chosen. Without the
  once-per-transaction marker, (B) bumps once per row (10k rows 441 ms against 16 ms), so the
  marker is part of the design. Eight writers × 150 transactions mixing session deletes and
  `system.user_access` writes in random order: no error under (B), 488 ms against 461 ms for (A).

- **What (B) costs, accepted.** A covered write at REPEATABLE READ or SERIALIZABLE fails at
  `COMMIT` with a serialization failure when another covered write committed after its snapshot:
  the ordinary retry contract of those levels, and no worse than the first build, which failed
  earlier, at the write. Sovrium and Better Auth write at READ COMMITTED (the engine's only
  REPEATABLE READ transaction is a read-only import from an outside database). Committing writers
  queue on the stamp row for the length of one commit. Better Auth groups several covered writes in
  one transaction (a password change deletes the other sessions and writes the account), which is
  what made the in-statement bump deadlock; at commit it cannot.
- **Three edges of (B), each stated so a change cannot reopen them silently.**
  - **TRUNCATE** has only statement-level triggers, which cannot be deferred: an `AFTER TRUNCATE`
    trigger bumps inside the statement. TRUNCATE already takes an exclusive lock on its table and
    is an operator's act; it keeps the condition, only not the lock order.
  - **`SET CONSTRAINTS ALL IMMEDIATE`** makes the deferred triggers fire at the end of each
    statement, which restores the first build's lock order: measured, the auditor's scenario
    deadlocks again. Visibility still holds. Neither Sovrium nor Better Auth issues it; a client
    that does accepts the deadlock risk on its own transactions.
  - **Another deferred constraint** on a covered table would fire in queue order around the bump
    and could take a lock after the stamp row. None exists today; adding one is a change to this
    decision.
- **Bulk writes, both engines.** PostgreSQL pays one marker check per row and one bump per
  transaction (100k rows: 143 ms against 99 ms with no trigger). SQLite has no statement-level
  trigger and no transaction-local state, so it bumps once per row: measured by the security
  audit at 100k inserts, 209 ms against 83 ms with no trigger. Both are accepted: covered tables
  are written row by row in normal use, and a bulk load of them is an import or a restore.
- **Database triggers** advance it on every `INSERT`, `UPDATE` and `DELETE` of the tables the
  evaluator reads about the caller: `auth.user` (role, ban, email, attributes), `auth.team`,
  `auth.team_member`, `system.user_access`; and on `DELETE` of `auth.session` (sign-out,
  revocation, a ban's session sweep). Triggers catch every writer: Better Auth, the engine, an
  automation, and an operator's SQL client. No cross-process notice is needed, because every
  process reads the same row.
- **The set of triggered tables equals the set of tables the evaluator reads about the caller.** A
  unit test holds the two lists equal. The founder's acceptance (2026-11-24) covers triggers on
  Better Auth's `member` and `organization` tables too; they are added the day the evaluator reads
  them, and not before, because a trigger on a table the evaluator never reads only costs writes.

  > **Amended 2026-12-23** ([ADR-185](./185-customer-organisations-on-better-auth.md) D6; built with its identity wave). That day has come for
  > `auth.member`: the evaluator reads the caller's member row for her active organisation, in the
  > same statement as her session. The table joins the trigger list on both databases, on insert,
  > update and delete, and so does the engine's closing state of an organisation.
  > `auth.organization` itself is still not read about the caller and stays without a trigger.

- **The session lookup reads the stamp with the session.** The memo is
  `(session id, stamp, config checksum) → caller identity and fingerprint inputs`, valid only
  while the stamp read with this request's session equals the stored one, and never past the
  session's `expires_at` or a ban's `ban_expires`, which change with time rather than with a
  write. The statement bound this buys is DEC-1666 point 6: on a repeat read where nothing about
  the reader changed, identity costs one statement (the session read carrying the stamp).
- **A ban in force refuses, with or without the memo** (DEC-1666 point 3). The session read that
  carries the stamp also carries `banned` and `ban_expires`; a ban in force answers `401`, as for a
  session that no longer stands, even when a session row remains. The read deletes nothing, and a
  ban whose `ban_expires` has passed admits the next request again without a write (point 4).
  This is a rule of the session read, not a memo property.
- **The memo also honours the five-minute ceiling** of D5: an entry older than five minutes is
  recomputed whatever the stamp says. DEC-1666 point 5 relies on it for the writers no trigger
  sees:
  - a load with triggers switched off (a restore with `session_replication_role = replica` or
    triggers disabled, a bulk import that drops them);
  - a PostgreSQL session in replica mode, where ordinary triggers do not fire;
  - a write to a table the evaluator does not read about the caller (for instance
    `auth.organization`), which is outside the guarantee by construction.

  After such a load, restarting the server empties every memo at once. The SQLite-to-PostgreSQL
  copy runs with `DISABLE TRIGGER USER`, which switches the deferred constraint triggers off as
  well, so copied rows move nothing. It needs no closing bump: it writes into a database built for
  it moments before, which no running process has read a stamp from, and the server that then
  serves it starts with an empty memo.

- **As built** (2026-11-26):
  - **The request's memory is held open until its answer is built, and never longer.** The memo
    publishes the caller's facts to the request while the session middleware's `next()` runs, and
    closes them when it returns. The write contract (ADR-068 A1) judges the write receipt for the
    caller only once the route has answered, which is after that point, so it read her role and
    groups a second time. An outer middleware may now hold the memory open around the rest of
    the request: `holdCallerFacts` in `src/presentation/api/middleware/stamped-session.ts`,
    used by the mutation-id middleware so the receipt reads the caller from
    the same memory the route did. The memory is closed when the held answer ends, however it ends:
    a program run later on the same request context (a live connection's periodic grant re-check,
    a stream's later events) reads every fact live. What the stamp vouches for is vouched for at
    the request, never for a connection's lifetime.
  - **A miss must cost no more than before the stamp.** The memo pays off on a repeat request; the
    first API request after sign-in finds no entry and reads the caller in full. The principle binds
    every change: the identity cost of a miss is at most the identity cost of the same request
    before the stamp, on both engines.
  - **The memory is published only once the session stands.** A request whose session the stamp
    vouched for but which is then turned down (the account is banned now, or the session's binding
    no longer matches the request) is answered as nobody, and its memory is closed at once, even
    when an outer middleware holds it open (`holdCallerFacts`); a banned account's cookie is not
    remembered (`src/presentation/api/middleware/stamped-session.ts`).

- **Where the memo is not used, and the statement bound is not promised.** An app that limits its
  sessions (idle, absolute, one per account) and a single sign-on session are judged by the auth
  library on every request, as before the stamp; so are an API key, an `Authorization` header and
  a request carrying more than one session cookie. **Since 2026-12-11 a page request is on the
  same road as an API request** (DEC-1783 C): a page resolves its reader through the stamp too,
  under the same exclusions, so a page served from memory costs one identity statement where it
  cost four ("As built (2026-12-11)" below). These keep today's identity cost and today's
  security, and a ban in force refuses on both roads. The `sql-statements-*` rows of `perf:check`
  therefore measure an app with no session limits and a session signed in without single sign-on.

- **The SQLite rebuild trap.** SQLite cannot alter most column properties in place, so a
  migration rebuilds a table: create a new table, copy the rows, drop the old one, rename the new
  one. Dropping the old table drops its triggers, silently; the renamed table has none. A Better
  Auth bump or a Sovrium migration that rebuilds `auth_user`, `auth_team`, `auth_team_member`,
  `auth_session` or `system_user_access` would switch the stamp off for that table. The stamp
  migration test therefore asserts, on both engines, that every covered table carries its triggers
  **after all migrations have run**, not only after the migration that created them.
- Port `application/ports/services/identity-stamp.ts` (`IdentityStamp`), Live
  `infrastructure/auth/identity-stamp-live.ts` as a `Layer.effect`; the trigger migration in
  `drizzle/`, appended, on both engines.
- **Every Better Auth bump re-checks the triggers**: a renamed table or column, or a new table
  the evaluator starts reading, must reach the trigger list and the equality test in the same
  change (`docs/infrastructure/framework/better-auth.md`).

The memo is a per-process map bounded like any other memo; it holds no answers. The fingerprint
of D3 is still computed on every request, from the memoised inputs.

### D9 — Read your own write, across processes

In one process, the generation bump precedes the response (D5), so the writer's next read
misses. Behind several `web` processes (ADR-065 shared mode) the bump reaches the other processes
through `pg_notify` after commit, asynchronously. The write receipt therefore carries the
post-commit generations, and the follow-up read sends `X-Sovrium-Min-Generation` (ADR-068 D3): a
process whose generation for a table is lower reads live, and does not store the answer.

The observable rules (DEC-1671 point 5): an **unmet** floor forces a live read of that table and
stores nothing, so a later reader without the floor cannot be served the older answer from this
read; a floor that is met changes nothing; a floor that is malformed or names a table the app does
not have is ignored, never refused (DEC-1665 point 13). Reading live is always correct, so an unmet
floor is never an error.

**What a floor is compared with, across processes** (amended 2026-11-26, D11). A per-process
counter means nothing to another process, so the receipt's `generation` is a position on a scale
every process that can receive the floor shares, and a floor is **met** when the reading process
knows of a write to that table at or past it:

| Deployment                                                                                                                                              | The receipt's `generation`                                                                                                                                                                                       | Floor met when                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One serving process: every SQLite deployment, and every PostgreSQL deployment today (role `all`)                                                        | the process clock (D11) just after the write's bump                                                                                                                                                              | the process's current generation of the table is at least the floor                                                                                                                                                                        |
| Several serving processes on one PostgreSQL database (a second server of any role, ADR-065 shared mode included; the sequence scale below is not built) | designed: a value of one database sequence, `system.write_generation`, drawn **after** the write's commit returned, in the same statement that sends its notice (D11). As built: each server's own process clock | designed: the highest such value the process has learned for the table is at least the floor. As built: **nothing is kept while a peer is heard** (D10), so every read is live on every server and a floor has nothing to be compared with |

Why each is sound:

- **One serving process.** A floor comes back to the process that issued it, or to a process
  started after the write committed (a restart). The second one's cache started empty after the
  write, so every answer it keeps already saw the write, and comparing the old process's number
  with its own clock can only cost a live read, never a stale one. Two servers of this
  release or a later one on one PostgreSQL database each say they are there and keep nothing while
  the other is heard (D10): both read every answer from the database, so neither can serve an
  answer the other's write changed.
- **Several processes** (the design of the sequence scale, not built; until it is, D10's rule
  above holds instead). The value of a floor is drawn after its write was visible to every
  session. A process that has learned a value V of the same sequence for the table, with V greater
  than the floor, learned it from a draw made after the floor's draw, so after the write was
  visible, and every answer it computed after learning V saw the write; V equal to the floor is the
  write itself, learned after its commit. Sequence values are unique, so there is no tie to
  break. An answer is stored with the generations read **before** its first statement, so an answer
  that hits under a met floor was computed after that knowledge. **A value drawn inside the writing
  transaction would break this**: it is visible to every session before the commit, the identity
  stamp's design (A) of D8, refused for the same reason. A command's notice (D11) carries no value
  and never raises what a process knows on this scale.
- **Unknown is live.** A floor on a scale the process cannot compare (a value from before a change
  of deployment mode, a malformed one), and every floor while the process's notice listener is
  down, reads live and stores nothing.

### D10 — On, in the release that introduces it; nothing kept wherever a write could go unheard

> **Amended 2026-11-28** (founder ruling of that day, recorded as DEC-1676 Amendment A5; DEC-1676
> Amendment A4 points 23 to 27). This decision first read "disabled until the writes it relies on
> are proven". Those conditions are met, and the cache is on.

The cache is on, by default and with no switch: no environment variable, no config key, no
per-table opt-out (DEC-1671 point 3, ADR-023 D3, ADR-069). One constant in code
(`READ_SET_CACHE_ENABLED`, `src/infrastructure/server/cache/read-set-cache-live.ts`) stays so that
keeping answers can be withdrawn in one line.

What had to hold first, and does:

- `Change Feed Write Coverage` is **enforcing**: every write to an app table goes through the
  announcing primitive, and every write route emits a feed event.
- D11 is built on both engines: the probe on SQLite; the listener, the heartbeat and the command
  notices on PostgreSQL. The cache was never on for one engine with the other's mechanism missing.
- The security audits are done ("Security audits" below).

It is switched on in the release that introduces it (0.48). No intermediate release ships the
servers' presence word with the store off: that would have made every upgrade path safe by
construction and delayed the feature by a release for every deployment, most of which run one
server. The price is the operating rule of the last row below.

The identity stamp (D8) does not depend on the change feed.

**When a server keeps nothing, or serves nothing for a while.** Each row fails closed: when the
server cannot be sure it has heard every write, the read is live and nothing is stored.

| Condition                                                                                                | Effect                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A process that is not a server's own boot (a CLI verb, a static build, a unit test)                      | keeps nothing: it holds the store that keeps nothing                                                                                                                                                                                                                                                                                                                                                             |
| A server for about a second after it starts on PostgreSQL                                                | keeps nothing until it has listened for a whole trust window (750 ms) without hearing another server and has heard its own heartbeat (DEC-1676 A4 point 27)                                                                                                                                                                                                                                                      |
| **Any second server on the same PostgreSQL database**, whatever its role, of this release or a later one | every server says it is there on a channel of its database four times a second and listens for the others; while another was heard within the trust window a server serves no kept answer and stores none, and every table moves each time one is heard. Both read every answer from the database (DEC-1676 A4 point 23). A server's own writes leave only while the others are hearing it: the write gate below |
| **A server that reads from replicas** (`DATABASE_READ_REPLICA_URLS` on PostgreSQL)                       | keeps nothing, as the rule and not as a stopgap: an answer read from a replica can be older than the write before it (DEC-1676 A4 point 25; `APP-SCALING-REPLICAS-012`)                                                                                                                                                                                                                                          |
| PostgreSQL, the notice listener down, unconfirmed, or without room in the connection budget (D11)        | that server serves and stores nothing until its listener is confirmed; every table then moves once if a notice may have been lost (D11), never for lateness alone. A server with no room to listen still says it is there                                                                                                                                                                                        |
| SQLite, the probe fails (an error reading `PRAGMA data_version`)                                         | that lookup reads live and stores nothing (DEC-1671 point 9)                                                                                                                                                                                                                                                                                                                                                     |
| **A server of a release before 0.48 beside a server of 0.48 or later, on one PostgreSQL database**       | **an operating rule, not a mechanism**: the older release says nothing, so the newer server cannot hear it. The older server is stopped before the newer one starts on the same database, and the same when rolling back; the two never overlap. A rolling deployment must not be used for that one upgrade (DEC-1676 A5 points 29, 31 and 33)                                                                   |

The bound when the operating rule is broken (DEC-1676 A5 point 30): an answer kept by the newer
server may be up to five minutes old, the store's ceiling, while the older server keeps writing
beside it and for at most five minutes after it stops. It costs freshness only: who may read what
is judged on every request from the database. PostgreSQL only: on SQLite a server sees any other
connection's commit at once, whatever wrote it. No criterion can hold this case, since it needs a
released binary running beside the server under test; the rule is documentation
(`src/docs/guides/upgrade-rollback.md`, `src/docs/operations/database-infrastructure.md`), and a
hosting service guarantees it for the units it runs.

A deployment of several serving processes gets kept answers when D9's sequence scale is built; the
second-server row is narrowed then, never before.

**The write gate: a server writes only while the others hear it** (as built on 2026-11-28; DEC-1676
Amendment A6). Presence protects a kept answer only if the server that writes is heard by the one
that keeps. So on PostgreSQL every statement of a server process leaves through one gated client
(`src/infrastructure/database/sql/own-write-admission.ts`), whoever issued it: a request, a function
endpoint, a schedule, a background sweep. A statement that may change an app table's rows is sent,
and a transaction that wrote one is committed, only while this server's own last word, known to
have gone out, began within the last 500 ms (the 750 ms trust window less one word's pace), and
only once every other server has had the time to stop keeping: the first word after a silence
has been out for a whole trust window, or, for a listening server that heard no other for a whole
window before it spoke, that word has come back. A newcomer therefore takes no write before the
servers already running have heard it. A write that arrives sooner
waits: under a second after a silence, not at all while the server is speaking. Reads are never
held.

- **The words never wait for a write's connection.** While any write transaction is open the
  server keeps one request connection for its words, from before the first transaction holds one
  until the last has ended (`src/infrastructure/database/sql/own-write-room.ts`). A pool with no
  connection to spare begins no more transactions than leave one free for the words.
- **A single request connection.** A server whose budget leaves it one request connection
  (`DATABASE_POOL_MAX` 2 or 3, plus one per AI listener, or more with read replicas) has none to
  keep, so it refuses a write still open about half a second after it began, and takes the
  others as usual (DEC-1676 A6 point 34; `API-DB-PROVIDER-044`).
- **How long a write waits.** Up to the request deadline. It is refused, to be sent again, only
  once the server's words have failed for ten seconds, and a request refused that way is answered
  `503` with a `Retry-After`. The half-second refusal of a single request connection is answered
  as a server error (DEC-1676 A6 point 37, `API-DB-PROVIDER-045`).
- **What a word carries.** The sender's id and a random value drawn for that word alone; a server
  counts as its own only a word carrying a value it drew. The channel is `sovrium_writes_servers`,
  the write listener's second channel, and the word is also that listener's heartbeat.

### D11 — Writes from another process (amended 2026-11-26, DEC-1676)

Write generations are counted per process, so a server does not see a write made by another
process on the same database. DEC-1676 point 5 fixes what a reader is promised per writer and
refuses "up to five minutes stale after one of the engine's own commands". This section is the
mechanism, decided by experiment on both engines.

**Each row of DEC-1676 point 5, and what meets it:**

| Writer (DEC-1676 point 5)                                                                                 | SQLite                                                                                                      | PostgreSQL                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The server's own writes                                                                                   | the per-table bump after commit (D5), as built                                                              | the same                                                                                                                                                                                                                                             |
| Another serving process on the same database (a second server, of any role)                               | n/a (ADR-065 D2 refuses the roles; a second SQLite process is seen by the probe)                            | each server hears the other's presence and keeps nothing while it does (D10): every read is live on both, so a write shows on the next read at once. The post-commit notice with a sequence value (D9) is not built; this row is narrowed when it is |
| `sovrium seed`, `sovrium import --apply`, the hosted seed (`instance/seed` runs `sovrium seed` in a unit) | the next lookup's `PRAGMA data_version` probe, at once, including commits made while the command still runs | the command's notice on `sovrium_writes` after each commit, and a closing notice of every table it wrote; the listener moves those tables' generations                                                                                               |
| Outside Sovrium (an SQL client, a load with triggers off)                                                 | seen at once by the same probe: stronger than the five minutes promised                                     | the five-minute ceiling; a restart empties the cache                                                                                                                                                                                                 |
| `sovrium restore`                                                                                         | refuses while the server runs; the restart empties the cache                                                | the manual says to stop the server first; the restart empties the cache                                                                                                                                                                              |

**SQLite: `PRAGMA data_version`, read on the connection that writes.** The server holds one
`bun:sqlite` connection for the whole process (`sqlite-serialized-client.ts`), shared by the
records path and Better Auth; the schema initializer opens a second one only for DDL at boot and
on a config reload. `PRAGMA data_version` returns a number that changes when another connection
has committed since this connection last asked. On each lookup the cache reads it **on that shared
connection, through the client's gate, outside any transaction**; when it differs from the value
last seen, every table of the app moves (the whole-database bump below) before the lookup compares
generations. Measured (Bun 1.4.5, WAL and the engine's pragmas, a throwaway file):

| Event                                                                                                                           | `data_version` on the server's connection                                     |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| a write on that connection; 1,000 writes; 5,000 writes crossing the auto-checkpoint; its own checkpoint                         | unchanged                                                                     |
| a write on another connection of the same process (the DDL connection)                                                          | moves                                                                         |
| another process commits and exits                                                                                               | moves; the rows are readable at once                                          |
| a command committing three batches 300 ms apart, polled every 20 ms                                                             | moved at 21, 314 and 628 ms: each commit is seen while the command still runs |
| a foreign commit while the server's connection holds an open read transaction                                                   | **not seen inside it**; seen once it ends                                     |
| a rolled-back foreign transaction; a read-only connection opening and closing; another connection writing only temporary tables | unchanged                                                                     |
| a checkpoint run by another connection; DDL on another connection                                                               | moves (a spurious miss, harmless)                                             |
| the database file replaced by a copy under the server                                                                           | unchanged: not seen (a restore refuses while the server runs)                 |
| cost per read, prepared                                                                                                         | 1.08 µs, against 0.10 µs for `SELECT 1` and 1.36 µs for a primary-key read    |

What follows from it:

- **It meets "the next read after the command has exited", and more**: a commit is visible to the
  server's next statement, and the probe sees it, whether the command is still running, has exited
  or was killed after committing. It also sees an SQL client at once, which DEC-1676 does not ask.
- **It is a coarse signal, so per-table generations stay.** It cannot say which table changed, so
  a foreign commit moves every table. It does not move for the process's own writes on its one
  connection, nor for that connection's own checkpoints, so a busy single-process app keeps its hit
  rate: only another process's commits (and the DDL connection's, at boot and on a config reload,
  when the config checksum already misses everything) empty it. A long import running beside the
  server makes every lookup a miss while it commits, which is correct.
- **It must be read outside a transaction.** Read inside another request's open transaction on the
  shared connection, it returns the value from that transaction's start and would hide a command's
  commit. The gate already makes a statement issued outside a transaction wait for it to end; the
  probe goes through the gate.
- **It is not a data statement.** It reads no row of any table, so it is issued on the raw handle
  behind the gate, not through the counting logger: a kept answer still costs no data statement
  (DEC-1671 point 12), and `X-Sovrium-Db-Queries` does not count it. A unit test holds that the
  probe runs once per lookup and never reaches the counting logger.
- **The generations are read before the answer is computed.** A lookup reads the probe, then
  the generations of the entry's tables; a miss stores its answer under the generations read
  **before** its first statement. A foreign commit during the computation therefore leaves an
  entry the next probe makes miss, never one that hides the commit.

**PostgreSQL: a notice on `sovrium_writes`, and a listener that knows when it is down.**

- **The channel.** One channel, `sovrium_writes`: the shared-mode channel ADR-065 D5 names for
  realtime fan-out and cache invalidation, defined here because the cache is its first user. Every
  payload is signed like the AI channels' (`notification-signature.ts`: `<signature> <payload>`,
  an HMAC under the key in `system.notification_signing_key`), and a payload that does not verify
  is dropped: a forged notice can only cost misses, never a stale answer, but in shared mode a
  forged sequence value could make floors look met, so nothing unsigned is read.
- **The payload.** `{"t":["orders","invoices"]}` names the tables a commit wrote; in shared mode it
  also carries `"g"`, the sequence value (D9). When the names would push the signed payload past
  7,800 bytes (PostgreSQL refuses 8,000: measured, `payload string too long` at 8,000 bytes and
  accepted at 7,999; 300 table names of about 20 characters take 6,818), the notice says
  `{"all":true}` instead: every table moves, which is correct and rare.
- **Who sends it, and when.** Every engine process that writes an app's tables and is not that
  database's role-`all` server: `sovrium seed`, `sovrium import --apply`, the unit the hosted seed
  runs, and in shared mode every `web` and `worker`. It is sent through the `WriteGenerations` port,
  whose Live in such a process is the notifier: the port's bump runs after each commit and before
  every other effect the commit releases (the automation dispatch, the webhook delivery, the
  AI-compute signal), so the notice is the first statement after it (DEC-1676 A3 point 16). A command
  also sends, when it ends, one notice naming every table it wrote, from a finalizer
  (`Effect.acquireRelease`), so an error or a signal it handles still announces what it committed.
  The role-`all` server sends no write notice for its own writes, since each notice is one
  statement: a second server on its database is covered by presence instead (D10), under which
  neither keeps anything. Measured round trip: 1.46 ms for `SELECT 1`, 1.94 ms for the statement
  that draws a sequence value and sends the notice.
- **Delivery is at commit, by construction.** Measured: a notice issued inside an open transaction
  is not delivered while it is open, is delivered at its commit, and a rolled-back transaction
  delivers nothing. A notice sent after the commit therefore never announces a write a reader
  cannot yet see. Delay from the sending statement to the listener's callback, 100 samples, sender's
  round trip included: 1.38 ms median, 11.3 ms at the 99th percentile, 15.2 ms at worst. The
  one-second bound of DEC-1676 has two orders of magnitude of room.
- **The listener.** One connection per server process, opened with `bun:sql`'s `listen`, the
  engine's query driver; it counts against `DATABASE_POOL_MAX` in
  `src/infrastructure/database/sql/postgres-connection-budget.ts`, beside the AI listeners, and is
  opened only when the total leaves a request connection beside it (from 3, plus one per AI
  listener and two per replica); below that, or when it cannot connect, the process starts, warns
  once and serves no kept answer (DEC-1676 A3 point 15). Measured:
  after the server terminated its backend, `bun:sql` reconnected and re-issued `LISTEN` 270 ms
  later and called the `onlisten` callback again; a notice sent while it was down was lost, and it
  gives **no signal when the connection drops**. The `pg` driver of `pg-notify-listener.ts` reports
  a terminated backend 4 ms later but never reconnects. Neither reports a server that stops
  answering: three seconds with the container paused raised no event from either.
- **The heartbeat: how a process knows its listener is down.** The listener also `LISTEN`s on a
  second channel, and the process sends a notice on it every 250 ms through the pool (designed as a
  channel of its own, `sovrium_writes_hb_<process id>`; as built, the server's word on
  `sovrium_writes_servers` of D10, heard on the same listen connection, is the heartbeat). The listener is **confirmed** while a heartbeat has come back within the
  last 750 ms, so a listener that stopped hearing is known within one second, whatever the failure
  (measured heartbeat round trip: 1.95 ms median, 7.0 ms at worst; during the paused server, no
  answer within one second). A heartbeat statement that hangs (a half-open connection) is given up
  after 10 s, and the next is sent only then: until it is given up the listener stays unconfirmed
  and nothing is kept, and trust returns within about 2 s after, so the cache reads live for at most
  about 12 s from the hang, while a merely paused PostgreSQL answers its held heartbeats on resume
  and is trusted again without that wait.
  While it is not confirmed, the process serves no kept answer and
  stores none (DEC-1676 point 6). When `onlisten` fires again and the next heartbeat comes back,
  every table of the app moves once (the whole-database bump below), then the cache serves again:
  the notices lost while it was down are covered by that bump. A heartbeat is not a data statement
  and runs outside any request, so no request's statement count sees it. A heartbeat is unsigned
  and carries only its number; only numbers this process sent count (DEC-1676 A3 point 18).
- **The trust window is dated from the send, on two clocks**. A
  heartbeat that comes back proves the listener heard every notice committed before it was
  **sent**, not before it arrived, so the 750 ms window runs from the send of the newest heartbeat
  that came back. It is read on the monotonic clock and on the wall clock, and either one past
  750 ms withholds trust: the monotonic clock stops while a machine sleeps, so a process waking
  from sleep reads live until a fresh heartbeat returns. Dating the window from the arrival would
  have stretched the bound by one heartbeat's delivery delay; this keeps it at 750 ms from the
  last proof.
- **A missing heartbeat number is a lost notice**. PostgreSQL
  delivers notices in commit order, so when a later heartbeat comes back and an earlier one never
  did, the listener lost whatever was sent between them: every table moves at that moment, whether
  or not the driver reported a reconnection. This closes a silent drop that `onlisten` alone would
  not report.
- **A late heartbeat is not a lost notice** (amended 2026-12-16, DEC-1863; built). A
  heartbeat that comes back after the 750 ms window, in order, with no reconnection reported, moves
  nothing. On one connection PostgreSQL delivers notices in commit order and never skips one, so a
  heartbeat that comes back proves the listener heard every notice committed before it was sent,
  however late it arrives. It confirms the listener from its send, as any heartbeat does: until one
  sent within the window has come back, the verdict stays `unknown` and nothing kept is served or
  stored. Of the listener's own signals, every table moves only on a lost notice: a heartbeat number
  that never came back while a later one did, a reconnection `onlisten` reports, a notice that
  says `all`, or the first heartbeat proof since the listener subscribed (what was committed before
  its `LISTEN` was not heard). Another server heard moves every table too (D10, unchanged). A
  heartbeat counts only once the write notices' channel has been listened on as often as the
  channel the heartbeat rides: the driver re-issues each channel's `LISTEN` in its own round trip,
  so after a reconnection a heartbeat can come back while the write notices' channel is not yet
  listened on again, and it proves nothing about that channel. A subscription given up on counts
  nothing should its `LISTEN` land later: only the `onlisten` of the subscription in use is
  counted. A reconnection the driver makes without calling `onlisten` while no heartbeat number is lost cannot happen in the pinned driver: a new `bun:sql` listen
  connection receives no notice until it has re-issued `LISTEN` for a channel, and every `LISTEN`
  it issues calls that channel's `onlisten` (`vendor/bun/src/js/internal/sql/postgres.ts`,
  `ListenConnection`: `#connect`, `#sweep`, `#subscribe`). A driver pin holds it: the
  terminated-backend test against the real driver asserts that `onlisten` ran again, so an upgrade
  that stops reporting a reconnection fails before it can hide a lost notice. Should that pin ever
  fail, the closer is the engine's: compare the listener's backend PID (read through the pool from
  `pg_stat_activity` at subscription) on a late heartbeat, and move every table when it changed.
  A late heartbeat alone therefore voids nothing, under machine load or on the first request after an idle spell (a server says no word while nobody calls).
- **An unsigned notice is logged at most once per 60 seconds**.
  It moves nothing, as stated above; the warning that one arrived is told once, and the notices
  dropped until the next warning are counted into it, so a flood of forged notices cannot flood
  the log.
- **A writer outside Sovrium on PostgreSQL** sends no notice: the five-minute ceiling stands, as
  DEC-1676 decided, and a restart empties the cache.
- **A command killed without running its finalizer** (`SIGKILL`, a crash of the runtime) between a
  commit and that commit's notice leaves that commit to the ceiling; on SQLite the probe covers it.
  Accepted by DEC-1676 amendment A2, under the conditions it states.

**The counter the cache needs**
(`src/infrastructure/server/cache/write-generations.ts`). A whole-database bump cannot be written over per-table counters, because a table no write has
touched yet has no counter to move, and an answer kept over it would survive. So:

1. **One process clock per app.** A table's generation is the value of the app's clock at that
   table's last bump; a bump advances the clock by one. A generation is still a whole number that
   rises with every write to its table (the wire contract and the manual are unchanged); two tables'
   values are no longer counted separately, which nothing promised.
2. **A whole-database bump.** Advancing the clock and recording that value as the database's epoch
   (one process serves one app; DEC-1676 A3 point 17); a table's current generation is the greater
   of its own and the database's epoch. Called by the SQLite probe
   when `data_version` moved, by the PostgreSQL listener when it reconnects and on a notice saying
   `all`.
3. **A notice bump.** The tables a received notice names move as a write would; on the
   shared-mode scale, the notice's sequence value also raises what the process knows for each named
   table (D9), and only a post-commit value may.
4. **The clock stays at module level**, as built, so a `--watch` restart keeps counting up.

The receipt keeps carrying the current generation after the bump; in role `all` that is the clock
(D9). Nothing on the wire changes in this wave.

**Why not the identity stamp's device for the app's tables.** D8 catches every writer of the
identity tables, an SQL client included, with triggers bumping a counter row. For the app's
tables it was measured and refused:

- On SQLite a per-row trigger multiplies a bulk write's cost: 100k inserts took 209 ms against
  83 ms with no trigger (D8), and the app's tables are exactly where bulk writes happen (an import,
  a seed). On PostgreSQL the deferred once-per-transaction bump costs less (143 ms against 99 ms),
  but a lookup would then read the counter, one statement per kept answer, where DEC-1671 point 12
  wants none, unless the trigger also sends the notice, which is what the commands already do
  without a trigger.
- The app's tables are created at runtime from the config, and SQLite rebuilds a table for most
  field changes, which drops its triggers silently (D8's rebuild trap): the trigger set would have
  to be re-created and re-tested after every schema migration of every app.
- What it would add is the SQL client on PostgreSQL, which DEC-1676 accepts at five minutes, and on
  SQLite the probe already sees the SQL client at once, for free.

**The rule for an operator** is DEC-1676 point 8 and lands in the manual with the cache, never
before. This record does not restate it.

**Build order for the cache lane**, so that nothing is kept before the guarantee holds (each
step's state is in the paragraph after the list):

1. The counter change above, with its unit tests.
2. The SQLite probe (a gated, uncounted `dataVersion()` on the serialized client) and the
   PostgreSQL listener with its heartbeat, each behind one port the cache consults before every
   lookup and every store: `application/ports/services/foreign-writes.ts` (`ForeignWrites`), its
   Lives `infrastructure/server/cache/foreign-writes-sqlite.ts` and
   `infrastructure/server/cache/foreign-writes-postgres.ts`.
3. The command notifier: the `WriteGenerations` Live of a process that is not its database's
   role-`all` server, on PostgreSQL, and the finalizer notice; the SQLite commands need nothing.
4. Bump first after a commit: the write-generation bump runs before every other effect the
   commit releases (DEC-1676 A3 point 16).
5. The Lives installed in the server runtime, with the write-listener slot of the connection
   budget and its two warnings (DEC-1676 A3 point 15), and the manual's sentence in the same
   commit.
6. The tests below, green on both engines.
7. The shared-mode sequence value (D9). Not built. In its place every server says it is there and
   keeps nothing while another is heard (D10), which is stricter; the sequence value is what
   later lets several serving processes keep answers.
8. The cache itself (D1 to D7), then its switch-on in its own change, after the security audits
   (D10).

**Current state** (the switch-on candidate, 2026-11-28).

| Step                                                                                                                                                                                                                      | State                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. One clock per app                                                                                                                                                                                                      | built and tested                                                                                                                                                                                                                                                                                                                                           |
| 2. The `ForeignWrites` port (`src/application/ports/services/foreign-writes.ts`) and its Lives (`src/infrastructure/server/cache/foreign-writes-sqlite.ts`, `src/infrastructure/server/cache/foreign-writes-postgres.ts`) | built and tested, with the audit's hardenings above: the trust window dated from the send on both clocks, a missing heartbeat number treated as lost notices, one warning per 60 s for unsigned notices                                                                                                                                                    |
| 3. The command notifier (`src/infrastructure/server/cache/command-write-notices.ts`)                                                                                                                                      | built and tested; each writing command's notifier is its own, removed alone when the command ends                                                                                                                                                                                                                                                          |
| 4. Bump first after a commit                                                                                                                                                                                              | built: the write generation moves before every other effect the commit releases (the automation dispatch, the webhook delivery, the AI-compute signal), at once outside a unit of writes and ahead of every kept effect when a unit commits (`AfterCommit.deferFirst`); in a writing command the bump is its notice, the first statement after each commit |
| 5. The Lives installed                                                                                                                                                                                                    | built: installed at a server's own boot only, never in a command; the listener's slot in the PostgreSQL connection budget and its two warnings (a total too small to hold it, a connection that cannot open, retried every 30 s), and the manual's sentence                                                                                                |
| 6. The tests                                                                                                                                                                                                              | unit and integration tests green; end to end, `API-DB-PROVIDER-043`, `API-TABLES-WRITE-RECEIPT-019` and `-020` green; `API-TABLES-WRITE-RECEIPT-021` (a table's figure served from memory, read again after `sovrium seed`) and `-022` (an automation run from the shell) green with the store on                                                          | enforcing | 7. The shared-mode sequence value (D9) | not built. Server presence stands in its place (`src/infrastructure/server/cache/server-presence.ts`): built and unit-tested, nothing kept on any server while another is heard, and every write of a server through the write gate (D10) |
| 8. The cache itself (D1 to D7), then its switch-on after the audits (D10)                                                                                                                                                 | built and **on**: `APP-PAGES-READ-SET-CACHE-001` to `-010` green on PostgreSQL and SQLite; `-011` (two servers on one database) is `test.fixme` until it is run on the two-server harness (`startPeerServer`)                                                                                                                                              |

The precondition of D10 is met: `Change Feed Write Coverage` is enforcing.

**Tests the implementation carries** (beside the Gates table's):

- **Another process's commit is seen on the next read.** SQLite: a child process commits, the next
  lookup misses; a child committing in batches is seen batch by batch while it still runs; a
  foreign commit made while a request holds a transaction is seen by the first lookup after it;
  the server's own writes and its own checkpoints never move the probe. PostgreSQL: a command's
  notice moves exactly the tables it names, within one second; a notice of more than 7,800 bytes
  becomes `all`; an unsigned notice moves nothing. Both, end to end: `sovrium seed` run against a
  running server, then the next read shows the seed, with the `X-Sovrium-Db-Queries` positive
  control of DEC-1671 point 12 (a hit before the seed, a miss after it).
- **A disconnected listener reads live.** The listener's backend terminated: within one second
  nothing is served from memory or stored; after the reconnection, every kept answer misses once.
  The server paused (no driver event): the heartbeat alone turns the cache off within one second;
  on resume nothing moves, and trust returns with the first heartbeat sent within the window
  (DEC-1863). A server process stopped and resumed (`APP-SERVER-CAPACITY-SHARED-011`): its late,
  in-order heartbeat moves nothing.
- **A floor from another process.** Role `all`: a floor issued before a restart is honoured by the
  new process without a stale answer. Shared mode, as a unit test of the floor check until ADR-065's
  two-process harness (its D8) exists: notices arriving out of order, a value drawn after commit
  met and a higher one met, an unknown or malformed floor read live, a command's notice never
  meeting a floor. The two-process E2E spec of the sequence scale lands with shared mode;
  until then nothing is kept on a server that hears another (D10).

## Threat model

| Threat                                                                  | Defence                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cross-permission leak: one caller served an answer computed for another | The fingerprint (D3) is in the key; it carries every caller fact any rule compares. A "two roles never share an answer" spec on both engines; a unit test that every field the evaluator reads is a fingerprint input                                                                                                                                                                                                                                                   |
| Stale grant: a revoked role, group, assignment or ban still served      | The fingerprint is recomputed per request from inputs memoised only under the identity stamp, which a trigger moves on every write to those tables (D8). The grant-revocation spec covers each grant kind, the operator's SQL client included                                                                                                                                                                                                                           |
| Revoked session still served                                            | Session delete moves the stamp; Better Auth refuses the session on the next lookup (no cookie cache)                                                                                                                                                                                                                                                                                                                                                                    |
| A ban written in the database with a session row left in place          | The stamp's session read carries the ban and refuses with 401 while it is in force (D8, DEC-1666 point 3); a lapsed ban admits again without a write                                                                                                                                                                                                                                                                                                                    |
| A writer no trigger sees (triggers off, replica mode, an unread table)  | The memo's five-minute ceiling (D8, DEC-1666 point 5); a restart empties every memo; the migration test reads the triggers after all migrations (SQLite rebuilds drop them)                                                                                                                                                                                                                                                                                             |
| The stamp visible before the write it records                           | A counter row moved in the writing transaction, visible with it; a sequence was measured to leak the new value before the commit and is refused (D8). A test reads between the write and its commit, and during the commit itself                                                                                                                                                                                                                                       |
| A sign-out or revocation deadlocking with an account update             | The PostgreSQL bump is deferred to commit, so the stamp row is every writer's last lock; a test runs the deadlock scenario and requires both transactions to commit (D8)                                                                                                                                                                                                                                                                                                |
| Anti-enumeration                                                        | An unreadable answer is cached as a 404 under the reader's fingerprint (D6); write receipts and read-set headers are filtered by the caller's read plan (ADR-068 D2)                                                                                                                                                                                                                                                                                                    |
| A writer the feed cannot see                                            | `Change Feed Write Coverage` enforcing before the switch-on (D10); the TTL ceiling (D5); the never-cache list (D6)                                                                                                                                                                                                                                                                                                                                                      |
| A rule depending on the clock or an outside value                       | Its answer is not cacheable (D3, D6)                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Timing as a side channel                                                | No `Server-Timing` for visitors; coarse phases only for members, hits shown only to an administrator or under `SOVRIUM_SERVER_TIMING=detail` (D6, DEC-1671 point 4).                                                                                                                                                                                                                                                                                                    |
| A write by another process (a command) served stale                     | SQLite: the `data_version` probe on every lookup, outside any transaction (D11). PostgreSQL: the commands' signed notice on `sovrium_writes`; no kept answer while the listener is unconfirmed by its heartbeat; every table moves when a notice may have been lost (a skipped heartbeat, a reported reconnection, the first proof after subscription); a merely late heartbeat moves nothing (D11)                                                                     |
| A write by another server on the same PostgreSQL database served stale  | Presence (D10): every server of this release or a later one says it is there and listens; a server that heard another within the trust window serves and stores nothing, and counts as alone only after a whole window of silence, also after its own start and after its listener reconnects. Two such servers both read every answer from the database. Every write of a server leaves through the write gate, only while its own words are being heard (D10)         |
| A forged presence word                                                  | The word is not signed, and need not be: it can only withdraw trust. A server counts as its own only a word carrying the value it drew for it. Hearing it never confirms a listener, never meets a floor and never names a table as unchanged; its only effects are "keep nothing for now" and "every table moved". Forged, it costs speed, never a wrong answer and never access. Anything that would grant trust is signed like a write notice (DEC-1676 A4 point 24) |
| A server of a release before 0.48 writing beside a newer one            | The operating rule of D10 (stop one before the other starts, on PostgreSQL), stated in the upgrade guide and guaranteed by the hosting service. Broken, the cost is bounded by the five-minute ceiling and is freshness only, never access (DEC-1676 A5)                                                                                                                                                                                                                |
| A read replica answering behind the primary                             | A server that reads from replicas keeps nothing (D10)                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A floor met by a process that has not seen the write                    | In role `all`, a floor returns to its process or to one started after the write; in shared mode, the floor and what a process knows are values of one sequence drawn after commit, never inside the transaction (D9)                                                                                                                                                                                                                                                    |
| A forged notice                                                         | Only signed notices are read; an unsigned one moves nothing and is logged at most once per 60 s, the dropped count carried into the next warning (D11). The stated exception is the heartbeat: unsigned, it carries only its number, proves only that the listener receives, and counts only when this process sent that number (DEC-1676 A3 point 18)                                                                                                                  |
| A listener that stopped hearing, or a machine that slept                | The heartbeat's 750 ms trust window runs from the send of the newest heartbeat that came back, on the monotonic and the wall clock, either past it withholding trust; a heartbeat number that never came back while a later one did moves every table (D11); a heartbeat that comes back late, in order, moves nothing (DEC-1863)                                                                                                                                       |
| Memory exhaustion                                                       | A fixed budget, LRU eviction, no answer above a quarter of the budget (D7)                                                                                                                                                                                                                                                                                                                                                                                              |
| A Better Auth upgrade renames a triggered table                         | The bump re-check (D8) and the equality test; the migration test fails when a covered table no longer moves the stamp                                                                                                                                                                                                                                                                                                                                                   |

## Gates

| Gate                                                                    | Enforces                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Kind                                                                                                                                                                                                               | Starts                                                        |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `Change Feed Write Coverage`                                            | D10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | drift check                                                                                                                                                                                                        | enforcing                                                     |
| Identity stamp coverage                                                 | D8: triggered tables = tables the evaluator reads about the caller                                                                                                                                                                                                                                                                                                                                                                                                                      | unit test                                                                                                                                                                                                          | enforcing                                                     |
| Stamp migration test                                                    | D8: a write to each covered table moves the stamp, and every covered table still carries its triggers after ALL migrations, on SQLite and PostgreSQL                                                                                                                                                                                                                                                                                                                                    | migration test                                                                                                                                                                                                     | enforcing                                                     |
| Stamp visibility and lock order (PostgreSQL)                            | D8's binding condition: a reader between the write and its commit, and one during the commit (widened by a lock the test holds on the stamp row), sees the old stamp with the old row, then the new pair; a rolled-back write leaves the stamp; the auditor's scenario (A deletes a session, B updates the user, A updates the same user) commits both; a 100-row write moves the stamp once; every covered table's stamp trigger is a deferred constraint trigger after all migrations | migration test, PostgreSQL container                                                                                                                                                                               |                                                               |
| Statements per plain records read                                       | D8, DEC-1666 point 6: at most 2 for one record, at most 3 for a page (rows and total); the fallback of DEC-1666 point 7 (at most 3 / at most 4) only by the product owner's amendment of that decision                                                                                                                                                                                                                                                                                  | `perf:check --counts` rows `sql-statements-record-read`, `sql-statements-list-read` (both engines; baseline 6 and 7 before the stamp, lowered)                                                                     |                                                               |
| Grant revocation                                                        | D3, D8                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | extended `specs/records-api/real-time-subscriptions/grant-revocation.spec.ts`, both engines                                                                                                                        | enforcing                                                     |
| Writes from another process                                             | D11: a foreign commit is seen on the next lookup (SQLite); a command's notice moves its tables within one second, a disconnected or silent listener serves nothing and moves every table on its return after a lost notice (PostgreSQL); the probe is never counted as a data statement                                                                                                                                                                                                 | unit and integration tests (a child process on SQLite, a PostgreSQL container); `sovrium seed` beside a running server, both engines                                                                               | , before the switch-on                                        |
| A floor from another process                                            | D9: role `all` across a restart; the shared-mode floor check as a unit test, then a two-process spec with ADR-065                                                                                                                                                                                                                                                                                                                                                                       | unit test; two-process spec with ADR-065 D8                                                                                                                                                                        | enforcing (unit); with shared mode (spec)                     |
| Two roles never share; a write invalidates; a system source is not kept | D2, D5, D6                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `APP-PAGES-READ-SET-CACHE-001` to `-010`, both engines, green with the store on                                                                                                                                    | enforcing                                                     |
| Two servers on one database keep nothing                                | D10: while a second server runs on the same PostgreSQL database both read every answer from the database, and each answers from memory again within a second of the other stopping                                                                                                                                                                                                                                                                                                      | unit tests of `server-presence.ts`; `APP-PAGES-READ-SET-CACHE-011` on the two-server harness (`startPeerServer`, `docs/architecture/testing-strategy/18-fixture-quick-reference.md`), `test.fixme` until run on it | unit tests with the switch-on; the spec with its harness      |
| A server with replicas keeps nothing                                    | D10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `APP-SCALING-REPLICAS-012`                                                                                                                                                                                         | with the switch-on                                            |
| A server's writes leave only while it is heard                          | D10's write gate: the admission, the connection kept for the words, a single request connection refusing a long write                                                                                                                                                                                                                                                                                                                                                                   | unit tests of `own-write-admission.ts` and `server-presence.ts`; `API-DB-PROVIDER-044` (green); `API-DB-PROVIDER-045` (the `503`, `test.fixme`)                                                                    | with the switch-on                                            |
| A release before 0.48 beside a newer one                                | D10's operating rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | none possible in the suite (it needs a released server); the upgrade guide and the hosting service's deploy order                                                                                                  | with 0.48                                                     |
| Security audit                                                          | the whole record                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `codebase-refactor-auditor`, recorded under "Security audits"                                                                                                                                                      | done: the stamp; the cache by four reviews, before the switch |

## Alternatives refused

- **An event-driven grant flush.** Grants live in `auth.*` and `system.user_access`, which the
  change feed never sees, and realtime's re-check is a periodic sweep. A flush driven by events
  would miss every grant change made outside the code paths that remember to send one, an
  operator's SQL client first. _Reopens_ never on its own; the identity stamp makes it pointless.
- **Better Auth's session cookie cache or secondary storage.** Both keep a session valid for
  their lifetime after it is revoked in the database. _Reopens_ never for authorisation.
- **A TTL-only cache.** Correct only up to its lifetime, and a lifetime short enough to be safe
  makes it useless. The TTL stays as a backstop (D5).
- **A cache shared between processes** (a table, an external store). Adds a network hop to every
  hit and a second source of truth; per-process memory invalidated by `pg_notify` (D9) keeps one.
  _Reopens_ when a measured fleet shows the miss rate across processes is what costs.
- **A read set declared by the author.** A forgotten dependency would serve a stale answer
  silently. The closure computed from the schema (D4) cannot forget.
- **Rejected for writes from another process (D11), each with what would reopen it.**
  - _A generation per table kept in a database table and read on every lookup._ It catches every
    engine writer on both engines, but a kept answer then costs a statement, where DEC-1671 point 12
    wants none, and every write takes a lock on its table's row. _Reopens_ if a fleet measures
    notices lost while the heartbeat reports the listener healthy.
  - _Triggers on every app table._ Measured and refused in D11 (bulk-write cost on SQLite, the
    rebuild trap on tables created at runtime, a statement per kept answer on PostgreSQL), for one
    gain DEC-1676 does not ask for. _Reopens_ if the product owner tightens the SQL-client row of
    DEC-1676 point 5.
  - _`pg_stat_user_tables` read on every lookup._ A catalog statement per kept answer; the
    statistics are not transactional, are flushed late and can be reset. _Reopens_ never as a
    correctness device.
  - _The modification time of the database or WAL file._ The server's own writes and checkpoints
    move it, which would empty the cache on every write of a single-process app; `data_version`
    was measured not to. _Reopens_ never.
  - _A shorter ceiling, or the five-minute ceiling alone, for the commands._ Refused by DEC-1676
    point 5.
  - _The WAL position (`pg_current_wal_lsn()`) as the floor's scale._ A plain role may read it
    (measured), but two reads with no WAL record between them return the same position, and a
    commit record is in the WAL before the commit is visible, so "at least the floor" could be met
    by an answer that did not see the write. Sequence values are unique. _Reopens_ if a sequence
    becomes unavailable to the app's role.
  - _A floor tagged with the process that issued it, read live everywhere else._ It needs a
    process identity on the wire, or packed into the number, and a database-assigned one to be
    unique; the sequence gives an order for the same price. _Reopens_ if the sequence draw shows on
    the write path's measurements.
  - _The `pg` driver's listener as it is (`pg-notify-listener.ts`)._ It reports a terminated
    backend but never reconnects (its errors are "recoverable on the next restart"), and like
    `bun:sql` it says nothing when the server stops answering; the heartbeat is needed either way,
    and `bun:sql` reconnects by itself. _Reopens_ if `bun:sql`'s `listen` proves unreliable.
- **Caching signed-in HTML.** It mixes every binding's freshness into one entry and makes a region
  swap (ADR-068 D5) invalidate the whole page. Answers are cached; pages are rendered.

## Where the plan's assumptions did not match today's code

The programme plan described this record before the code was re-read. Corrections, now part of
the decision:

1. **There is no role table and no ban table.** The role and the ban are columns of `auth.user`
   (Better Auth's admin plugin); roles themselves are declared in the config, covered by the
   config checksum. The triggers sit on `auth.user`.
2. **Groups are Better Auth teams**: `auth.team` and `auth.team_member`.
3. **`auth.member` and `auth.organization` are not read by the evaluator.** Only the org-team
   seeder and the org-team repository use them. They are not triggered until the evaluator reads
   them (D8).
4. **`system.user_access` was missing from the plan's list.** It is Sovrium's own table, read for
   assignment roles and assigned ids on every scoped table, and the feed does not see it. It is
   triggered.
5. **The session lookup is Better Auth's `getSession`, not a Sovrium statement.** "Read the stamp
   in the same statement" therefore needs N4 to own the memo path's session read (one Sovrium
   query over `auth.session`, `auth.user` and the stamp), or to accept one extra statement.
   Today's cost is measured (6 statements for one record, 7 for a page, D8's context); the bound
   is DEC-1666 point 6 (at most 2 and at most 3), and the one-extra-statement fallback (at most 3
   and at most 4) is the product owner's to take, by amending DEC-1666, never the implementer's.
6. **The config checksum does not exist yet.** The stored checksum hashes tables only; the key
   needs a digest of the whole decoded app (D2).
7. **Two expiries change with time, not with a write**: a session's `expires_at` and a ban's
   `ban_expires`. No trigger can see them; the memo honours both (D8).
8. **The TTL ceiling had no value.** This record sets it at five minutes, for the audit to
   confirm (D5).
9. **A ban is judged on the session read** (corrected 2026-11-26 from DEC-1666's
   measurement). The plan assumed a ban was part of the identity the memo would reuse; D8 requires
   the ban check on the stamp's session read.
10. **A third statement in today's identity cost**: the JWT plugin's `auth.jwks` read on every
    session lookup. A Sovrium-owned session read on the memo path does not run Better Auth's
    `/get-session` hooks, so it does not pay it; N4 confirms no records client relies on the
    `set-auth-jwt` header before dropping it from that path.
11. **The memo honours the TTL ceiling too**, not only the stamp, because some writers move no
    trigger (D8). And SQLite's rebuild migrations drop triggers silently, so the migration test
    reads the triggers after all migrations.
12. **A counter row on PostgreSQL would serialise the covered writes**, so the first draft of D8
    chose a sequence. Measured on 2026-11-26: a sequence shows its new value before the
    commit (refused), and a counter row bumped by a deferred trigger at commit neither does that nor
    deadlocks. D8 uses the latter.
13. **The five-minute ceiling was not enough for the engine's own commands** (DEC-1676 point 5).
    The record had treated every out-of-process writer like an SQL client. D11 now meets the
    commands' row on both engines and keeps the ceiling for writers outside Sovrium only.
14. **ADR-065 D5's cross-process channel does not exist yet.** Realtime is in-process and
    `LISTEN`/`NOTIFY` serves only the AI listeners, whose `pg` listener never reconnects. D11
    defines the channel (`sovrium_writes`) and a listener that reconnects and knows when it is down;
    shared mode reuses both when it lands.
15. **A per-process counter cannot carry a floor across processes.** ADR-068 A1 left this to the
    cache; D9 now fixes the scale (the process clock in role `all`, a sequence drawn after commit in
    shared mode), and D11 turns the per-table counters into one clock per app.

## Consequences

- A revisited dashboard answers from memory until a write touches what it read, with no config
  change and no key (ADR-069). A system source still runs on every render; declarative read
  models are kept.
- A plain records read pays identity plus the query, and a revoked grant still takes effect on the
  next request.
- Sovrium adds triggers to tables Better Auth owns. Every Better Auth bump re-checks them
  (`docs/infrastructure/framework/better-auth.md`).
- A writer that bypasses the change feed is a defect the coverage gate fails.
- An operator's own commands need nothing: on SQLite their writes reach the next read at once, on
  PostgreSQL within a second (D11). Each PostgreSQL server process spends one connection of its
  `DATABASE_POOL_MAX` on the listener, when the total has room for it, and sends itself four
  heartbeat notices a second; each SQLite lookup reads one pragma.

## What this record guarantees

No reader is given an answer
computed for someone else (D2, D3), none is given an answer older than a write the server could
hear (D5, D11), wherever a write could go unheard nothing is kept (D10), and a server's write
leaves only while the other servers of its database are hearing it (D10). The reads a page makes
together judge one snapshot of the reader's facts, a newcomer server takes no write before the
servers already running have heard it, and one shared definition decides what reads the clock (D6).

## As built: the switch-on (2026-11-28)

What is on the switch-on candidate, read against D1 to D7 and D9 to D11. It replaces the design
text above wherever the two differ. The pattern is
[read-set-caching.md](../patterns/read-set-caching.md).

- **D10: on.** `READ_SET_CACHE_ENABLED`
  (`src/infrastructure/server/cache/read-set-cache-live.ts`) is `true`. A server's own boot holds
  a store; every other process (a CLI verb, a static build, a unit test), and a server that reads
  from replicas, holds the store that keeps nothing. The constant has no environment variable and
  no config key.
- **D1: what is kept is narrower than designed.** A table's figures, wherever they are asked
  from, and the records reads a signed-in reader's page makes for itself (a list, a record, a
  view's records, the rows its drawing reads). **Read-model answers are not kept**, nor is any
  system-source answer (DEC-1671 points 1 and 2). _Amended 2026-12-11 (DEC-1783 A)_: a signed-in
  reader's own records reads from her browser are kept too; a key, a token, a visitor and a
  request carrying two session cookies read their records live ("As built (2026-12-11)" below).
- **D4: the read set is the schema closure, computed from the config.** `readSetClosureOf`
  (`src/domain/models/app/tables/answer-read-set-service.ts`, pure): the tables the read names,
  plus every table a definition already in the set names anywhere or reads backwards through a
  relationship, followed transitively. No recorder exists.
- **D2: the key** is the app's config digest, the permission fingerprint, the read as asked, and
  the generation of every table of the closure, taken before the read's first statement
  (`keptAnswerKeyOf`).
- **D6: never kept, as built** (DEC-1671 Amendment A1 point 14). Decided from the config and the
  read as asked (`mayKeep`), before anything is read: a closure holding a table served from an
  outside database, a view computed by SQL or refreshed on a schedule, **a table showing a
  person** (`user`, `created-by`, `updated-by`, `deleted-by`: the user directory is written off
  the tables' write road), **a table whose records can be shared** (`permissions.share`), **a
  table a relationship with read state points at** (each reader's unread count moves with her own
  reading), a field type or a table option the closure does not follow (two allow-lists that fail
  closed; files and comments among them), or a table whose row rule, view, business rule or
  read-time value reads the clock; and any read naming a relative date or carrying a calendar day
  or an instant. A system source is run on every render. D6's line "an unreadable answer is
  cached as the 404 the reader is given" holds for the reads that are kept.
- **A links-only update moves its table** (DEC-1684): an update whose only change is a
  many-to-many list is announced like any other update, so a page served from memory reads again
  and shows what the record computes from its links as they stand after
  (`APP-PAGES-READ-SET-CACHE-010`).
- **D7** is built as designed: 32 MB per process with a quarter-budget admission limit and a
  five-minute ceiling.
- **D9: a floor that is not reached reads live and stores nothing.** The sequence scale for
  several processes is not built; presence (next point) stands in its place.
- **D10, D11: other processes.** SQLite's `data_version` probe; PostgreSQL's signed notices on
  `sovrium_writes`, the listener and its heartbeat (`foreign-writes-postgres.ts`), the commands'
  notices (`command-write-notices.ts`), and **server presence** (`server-presence.ts`): every
  server says it is there on the channel `sovrium_writes_servers` of its database every 250 ms,
  each word carrying its id and a value drawn for that word, and, when it has a listener, hears
  the others; it trusts what it kept only after 750 ms without hearing one, read on the monotonic
  and the wall clock, and says once in its log when it stops keeping because it hears another and
  once when it is alone again. Every write of a server leaves through the write gate of D10. `sovrium automations test` and
  `sovrium automations held --release` are writers like `sovrium seed` (DEC-1676 A4 point 21).
- **How a spec sees a hit** (DEC-1671 A1 point 17, DEC-1670 Amendment 7). A criterion about cost
  states two costs: _read_, what a request right after a write to its tables costs, and _asked
  again_, the same request with nothing written in between. The round "write, read, read again"
  is retried, write included, until the repeat costs less, since a server keeps nothing for a
  moment after it starts; only that positive control is waited for, and every assertion after it
  is exact.
- **The E2E harness sends the same notice.** `executeQuery` is a writer in another process, so on
  PostgreSQL it sends the signed `all` notice after its commit (`specs/fixtures/sql-write-notice.ts`),
  signed by the database with the expression the engine's triggers use.
- **An idle server holds one connection**, the one that hears (DEC-1676 A4 point 26,
  `APP-SCALING-REPLICAS-005`, green): a server nobody calls stops speaking, and speaks again at
  the first statement a request or a run sends.
- **Two criteria follow the build**: two servers of one release on one database, end to end
  (`APP-PAGES-READ-SET-CACHE-011`, on `startPeerServer`; the log lines of DEC-1676 A4 point 24 are
  unit-tested), and the `503` for a write refused on a single request connection
  (`API-DB-PROVIDER-045`).

## Amendment (2026-12-08): single-flight is not caching, from ADR-073

**Status of this amendment: as designed.**

ADR-073 D3 adds **single-flight**: identical reads in flight (same read, same write generations,
same permission fingerprint) share one computation. It is not a decision of this record and
changes none of it:

- **Single-flight keeps nothing.** The shared computation is dropped when it settles; a later
  identical read computes again unless D1 to D6 let this cache keep the answer. Only a pure read
  is shared: a read-model run that may act is never shared, since sharing it would run its action
  once for several callers. Which of D6's other never-kept cases may be shared in flight is
  decided by W0-3's lane with the toolchain owner, against one test: the shared answer is never
  older than the one the caller would have computed alone.
- **The key is at least as narrow as D2's**: the permission fingerprint (D3) is in it, so two
  callers with different verdicts never share a computation.
- **Never widen this cache to obtain it.** Widening what this cache keeps (a new followed field
  type, the comments, user fields) remains a decision of its own, with a product decision, a
  security review and RED specs, in that order. A lane that needs fewer computations under a
  burst adds single-flight (`SC4.1`, the shape of
  `src/infrastructure/forms/busy-times-cache-live.ts`), never a cache key (`SC4.2`).
- The PostgreSQL trust window (D10, D11) is untouched here; any change to it is a later
  amendment of this record, after the security review. (The 2026-12-16 amendment of D11 keeps the
  window and changes only what moves every table; "Security audits" above.)

## As built (2026-12-11): a reader's own reads, a page's reader, a page's late answer

**Status of this section: as built on `main`.** The rulings are DEC-1783 (A and C; B ruled "not
now") and DEC-1780 Amendment A7 in `docs/user-stories/decisions.md`; this section says what the
code does and where, and does not restate their reasons. Where it differs from D1, D8 or the
switch-on section above, this section wins.

**What is kept, and for whom.**

| Caller                                                                                                          | Records reads (a list, a view's records, one record; any sort, filter, search or window) | A table's figures       |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------- |
| A signed-in reader's page                                                                                       | kept                                                                                     | kept                    |
| A signed-in reader's browser: **one** session cookie, no `Authorization`, no `x-api-key`                        | kept (since 2026-12-11)                                                                  | kept                    |
| An API key, a bearer token (an MCP or OAuth client), a visitor, a request carrying more than one session cookie | live                                                                                     | kept                    |
| An API key **limited to some records** (`apiKeyScope.records`)                                                  | live                                                                                     | live (since 2026-12-24) |

- **Why a limited key's figures are live.** It asks as its owner's account while it reads fewer rows,
  and the fingerprint names the account, not the key's limit. So neither its figures nor its records
  reads are kept.
- **Where it is decided.** `keepsRead` in `src/presentation/api/tables/kept-read.ts`: a `GET`, a
  query that decodes as written (`readsAsWritten`), and for records a reader who is not a guest,
  reached through her page or through `presentsOneSessionCookieOnly`, which asks
  `carriesOneSessionCookieOnly` and `carriesKeyOrToken`
  (`src/domain/models/app/auth/session-cookie.ts`). It reads the credential the request carries,
  never a header a client sends about itself.
- **What may be kept is unchanged.** The same `mayKeep` (never the clock, a relative date, a
  person field, a shareable table, a read-state relationship, an outside source, a SQL view, an
  unfollowed field type or table option), the same key (D2), the same fingerprint (D3), which
  **names the reader's account** whenever an answer may name its reader, the same 32 MB budget and
  five-minute ceiling (D7, D5). Every keepable read is kept, not only a costly one.
- **Voided by** what voids any kept answer (D5): a write to a table of its read set (her own at
  once, since the generation moves before the write's answer), a config reload, another process's
  write heard through D11, the listener down or another server heard (D10), the ceiling.
- **A read carrying `X-Sovrium-Min-Generation` that the process has not reached is read live and
  keeps nothing** (D9). A spec that needs a read to reach the database whatever was read before it
  sends such a floor (`liveReadHeaders`, `specs/helpers/held-database-reads.ts`); a floor already
  met changes nothing.
- **Same-role sharing: not now** (DEC-1783 B). Two accounts of one role never share a kept answer;
  the reopening conditions are the decision's.

**A page's reader, through the stamp** (DEC-1783 C). A page request reads its session with the
stamp in one statement and takes the reader's groups and assignment roles from the memo while the
stamp stands, exactly as the API road does (D8): `readStampedCookieSession`
(`src/application/use-cases/tables/stamped-session-read.ts`) is the one rule both roads ask, the
page's half is `src/infrastructure/server/page-stamped-session.ts`, and the render reads the
vouched facts through `src/infrastructure/server/cache/page-reader-memory.ts`. The memo's bounds
are D8's: the five-minute ceiling (`IDENTITY_MEMO_CEILING_MS`), voided at once by the triggers on
`auth.user`, `auth.team`, `auth.team_member`, `system.user_access` and a deleted `auth.session`.
Where the memo is not used on the API road (session limits, single sign-on, more than one session
cookie, a key or a token) a page reads its reader in full, as before, and a miss never costs more
than the same page before the stamp.

**Three ways an answer is reused, and only one keeps it.**

| Mechanism                                           | Who receives it                                                    | Lifetime                                           | Keyed by                                                             | Where                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| The read-set cache (this record)                    | any later reader with the same key                                 | until voided (D5) or evicted                       | D2: read, read set, fingerprint, config digest, generations          | `ReadSetCache`, `src/infrastructure/server/cache/`                                |
| Single-flight (ADR-073 D3, `SC4.1`)                 | readers who arrive while the computation runs                      | until the computation settles; **nothing is kept** | read, generations, fingerprint                                       | `answerShared`, `src/application/use-cases/tables/shared-answer.ts`               |
| The hand-over of a page's late answer (DEC-1780 A7) | **the one reader** whose page stopped waiting, once, by her island | until taken, or until the page's own wait ends     | read key, fingerprint and owner; held apart from the reads in flight | `ReadsInFlight` holder, `src/infrastructure/server/cache/reads-in-flight-live.ts` |

- **Single-flight is not caching**, and **a hand-over is not keeping**: neither is ever written to
  this cache, neither widens what it may keep (`SC4.2`), and neither is shared between servers.
- **The hand-over, as built.** Past its allowance a page arrives without a block-only read's
  answer; the read is not stopped. If it finishes before the island asks, its answer is held for
  that reader alone and taken once, with no new statement (`fromHeld`). It is held only for a
  shape this cache could keep (`mayKeep`, `readsAsWritten`), whoever the reader, so a visitor's
  board benefits too; a system-source, read-model, outside-source or SQL-view answer is never
  held. It is dropped, and the island computes again, when a write moved a generation of what it
  read, when the verdict on other processes' writes is `unknown` after the wait below (the listener
  unconfirmed, a peer server on the database), or when the page's wait ends. Bounded per server at 256 answers
  (`HELD_ANSWERS_MAX`) and about 8 million characters (`HELD_CHARACTERS_MAX`, 8 MiB); an answer past
  either is not held, and its island reads again.
- **A held answer waits for the listener's next proof, briefly** (amended 2026-12-16, DEC-1863
  point 4; built, as the port member `ForeignWrites.catchUpWithin`). When the verdict is `unknown` only because the last proof is old (the
  listener subscribed, its key read, no reconnection pending), the take waits until the verdict is
  `current` again, at most min(1 s, the held answer's remaining life, which is the page's wait), then
  compares the stamp as above. On timeout, or on any other `unknown` (a reconnection pending, a
  peer server heard, no listener), it is dropped and the island reads again. The wait spends
  nothing a re-read would not: a re-read waits for a pool connection on the same busy server, then
  reads the table. Nothing else waits: a joiner and the read-set cache keep the rule above
  (`unknown` reads live); applying the wait to a joiner is recorded, not ordered, until a
  `perf:check` shape shows joiners computing again under load. The `ForeignWrites` port needs to
  tell an old proof from every other `unknown` for this, without widening what `current` means.

## Review

**Review date**: when `APP-PAGES-READ-SET-CACHE-011` and `API-DB-PROVIDER-045` are green, when D9's sequence scale is built (it narrows D10's second-server row), and 2027-05-26.
