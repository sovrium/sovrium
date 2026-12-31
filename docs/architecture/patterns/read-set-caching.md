# Read-set caching: an answer kept until a write touches what it read

**Status**: as built, and **on** (2026-11-28). A server keeps answers between writes in the
release that introduces the cache, with no setting for it
([ADR-070](../decisions/070-read-set-cache-and-identity-stamp.md) D10, DEC-1676 Amendment A5).
Where this page and the design text of ADR-070 differ, this page is the
code. Lane checklist: `.claude/rules/data-loading.md` §3a.

**Scope**: the answers a server keeps in memory between writes, what decides that an answer may
be kept, and how a write made by another process reaches it. The identity stamp (ADR-070 D8) and
the browser's own cache are not on this page.

## Rationale

A page a team opens all day asks the same questions of the same tables, and most of the time
nothing was written in between. The answer can be kept, provided no reader is ever given an
answer older than a write that changed it, and no reader is ever given an answer computed for
someone else. Both conditions are met by the **key**, never by a flush:

```text
key = digest of the decoded app            a config reload asks for none of the old answers
    + who the answer was computed for      the permission fingerprint, computed on every request
    + the read as asked, whole             its address and every parameter that shapes the answer
    + the write generation of every table of its read set
```

A write moves a generation, a lost grant changes the fingerprint, a reload changes the digest: the
next key differs and the old entry is never asked for again. It leaves when the store needs its
room (32 MB per process, least recently used first) or at its five-minute ceiling.

## What is built

| Part                       | Where                                                                                                | What it holds                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The one consulting program | `src/application/use-cases/tables/kept-answer.ts` (`answerKept`, `keptPageRows`, `mayKeep`)          | the key, the order of operations, the floor, "a store failure is a live read"                                                                           |
| The port                   | `src/application/ports/services/read-set-cache.ts` (`ReadSetCache`, a `Context.Reference`)           | text under a key; its default keeps nothing, so a CLI verb, a static build and a unit test read live                                                    |
| The store                  | `src/infrastructure/server/cache/read-set-cache-live.ts`                                             | the byte budget, the recency order, the ceiling, the constant `READ_SET_CACHE_ENABLED` (on), and "a server reading from replicas keeps nothing"         |
| The read set               | `src/domain/models/app/tables/answer-read-set-service.ts` (`readSetClosureOf`, `unkeepableReasonOf`) | the schema closure and the reasons an answer is never kept, pure                                                                                        |
| Write generations          | `src/infrastructure/server/cache/write-generations.ts`                                               | one clock per process; a table's generation is the greater of its last write, its last notice from another process, and the database's epoch            |
| Other processes' writes    | `src/infrastructure/server/cache/foreign-writes-*.ts`, `command-write-notices.ts`, `write-notice.ts` | SQLite: `PRAGMA data_version`. PostgreSQL: a signed notice on `sovrium_writes`, a listener, and a heartbeat that tells whether the listener still hears |
| Other servers              | `src/infrastructure/server/cache/server-presence.ts`                                                 | PostgreSQL: each server says it is there on `sovrium_writes_servers` and hears the others; nothing is kept while another is heard                       |
| The write gate             | `src/infrastructure/database/sql/own-write-admission.ts`, `own-write-room.ts`                        | PostgreSQL: every statement of a server leaves through one gated client; a write leaves only while the server's own words are being heard               |
| The routes                 | `src/presentation/api/tables/kept-read.ts`, `src/presentation/api/pages/kept-page-rows.ts`           | which reads are kept at all                                                                                                                             |

### What is kept

- A table's figures (`GET /api/tables/:table/aggregate`), wherever they are asked from.
- The records reads a **signed-in reader's page makes for itself**: a list, a record, a view's
  records, and the rows its drawing reads. A page says so through a symbol on the request's
  environment that no header, query or body can set (`PAGE_READ_ENV_KEY`).

Nothing else. The records API's own callers and a visitor's page read their records live. **No
read-model answer and no system-source answer is kept** (DEC-1671 points 1 and 2): a system source
is run on every render, as before.

A store exists only in a server's own boot. A CLI verb, a static build and a unit test hold the
store that keeps nothing, and so does a server that reads from replicas
(`DATABASE_READ_REPLICA_URLS` on PostgreSQL): an answer read from a replica can be older than the
write before it (DEC-1676 A4 point 25).

### The read set is computed from the config, not observed

ADR-070 D4 designed a recorder at the repository layer that noted each table as the computation
read it. That was not built. The read set of an answer is **the tables the read names plus their
schema closure**, computed from the decoded app alone (DEC-1679 A2 point 3): a table joins the
closure as soon as the definition of a table already in it names it anywhere (a field, a row
rule, a view), or holds a relationship that a lookup, rollup or count of that table reads
backwards, followed transitively.

The closure is deliberately wider than what one read uses and never narrower. The invariant a
kept answer relies on is: **a write that changes any value the answer carries moves the
generation of at least one table of its read set.** A recorder can forget a read; a closure
computed from the schema cannot, and it costs nothing per request.

### What is never kept

Decided before anything is read, from the config and the read as asked (`mayKeep`). An answer is
read live, and not stored, when its closure holds:

| Reason              | A table that                                                                                         | Why a generation cannot follow it                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `outside-source`    | is served from an outside database (ADR-064)                                                         | its writes never pass the announcing write road                              |
| `computed-view`     | has a view computed by SQL or refreshed on a schedule                                                | what it reads is not in the schema                                           |
| `people`            | shows a person (`user`, `created-by`, `updated-by`, `deleted-by`)                                    | names, emails and pictures are written by the sign-in library, off that road |
| `unfollowed-option` | carries a table option the closure does not follow, or lets a record be shared (`permissions.share`) | who reads a row then depends on rows no generation covers                    |
| `unfollowed-option` | is pointed at by a relationship that declares `readState`                                            | each reader's unread count moves with her own reading, which is no write     |
| `unfollowed-field`  | has a field of a type the closure does not follow                                                    | unknown until someone states why it is safe                                  |
| `clock`             | has a row rule, a view, a business rule or a read-time value that reads the clock                    | the answer changes with no write                                             |

and, whatever its tables, when the **read itself** names a relative date or carries a calendar day
or an instant: a page resolves `$today` and `$now` to such a literal before it asks, so the read
cannot be told from a read of the clock. A table the app does not declare refuses.

The two allow-lists (`FOLLOWED_FIELD_TYPES`, `FOLLOWED_TABLE_OPTIONS`) fail closed: a new field
type or table option makes every table using it read live until it is added with its reason.
Files and comments are read live. Narrowing any row of this list is a
decision of its own (DEC-1671 Amendment A1 point 14).

### The order that makes a kept answer safe

1. The process first catches up with what **other** processes committed (`ForeignWrites`). If it
   cannot tell (the PostgreSQL listener is not confirmed, another server was heard within the
   trust window, the SQLite probe failed), the read is live and nothing is stored.
2. The generations of the read set are taken **before** the read's first statement, and the
   answer is stored under those. A write that commits while the read runs moves a generation past
   the one the answer is stored under: the entry can only miss, never hide the write.
3. A read may carry a floor per table (what a write's receipt gave its writer). A floor this
   process has not reached is read live and not stored.
4. A lookup or a store that fails is logged with its cause and the read is made live.

### A write from another process

| Engine     | How the server learns of it                                                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SQLite     | `PRAGMA data_version` moves on any other connection's commit; every table then moves once                                                                                                                                    |
| PostgreSQL | the writer sends a signed notice on `sovrium_writes` as the first statement after each commit, and a closing one; the server's listener moves the tables it names, or every table on `all`. An unsigned notice moves nothing |

On PostgreSQL a heartbeat that stops coming back turns the cache off within one second; one stuck on
a half-open connection is given up after 10 s (`WORD_GIVEN_UP_AFTER_MS`), so the server reads live
for at most about 12 s, then moves every table once and keeps answers again, and a paused database
that resumes recovers as soon as its held heartbeats are answered. A heartbeat that comes back late
but in order moves nothing: only a lost notice (a heartbeat number skipped, a reconnection
`onlisten` reports, a notice saying `all`, or the first heartbeat proof since the listener
subscribed) moves every table (ADR-070 D11, amended by DEC-1863). A heartbeat counts only once the
write notices' channel has been listened on again as often as the heartbeat's own.

`sovrium seed`, `sovrium import --apply` and a hosted seed send it through the `WriteGenerations`
port's Live. A command killed outright between a commit and its notice leaves that one commit to
the five-minute ceiling (ADR-070 D11).

An update that changes only a record's links is a write of its table like any other (DEC-1684).

### Several servers on one PostgreSQL database

Every server says it is there on one channel of its database (`sovrium_writes_servers`) every 250 ms,
with or without a listener, and a server with a listener hears the others. While another server
was heard within the last 750 ms, a server serves no kept answer and stores none, and every table
moves each time one is heard. It counts as alone only after a whole 750 ms of silence, read on the
monotonic and the wall clock: after its own start, after its listener reconnects, and after the
last word of a server that left. So two servers on one database both read every answer from the
database, and a server keeps nothing for about a second after it starts.

The word carries the sender's id and a random value drawn for that word alone, and nothing a
decision reads; a server counts as its own only a word carrying a value it drew. It is not signed:
hearing it can only withhold trust, never grant it (DEC-1676 A4 point 24). A server says once in
its log when it stops keeping because it hears another, and once when it is alone again.

**A server writes only while the others hear it.** Presence protects a kept answer only if the
writing server is heard, so every statement of a server process leaves through one gated client
(`src/infrastructure/database/sql/own-write-admission.ts`), whoever issued it: a request, a
function endpoint, a schedule, a background sweep. A statement that may change an app table's
rows is sent, and a transaction that wrote one is committed, only while the server's own last
word, known to have gone out, began within the last 500 ms, and only once every other server has
had the time to stop keeping (a newcomer takes no write before the servers already running have
heard it). Reads are never held.

| Case                                    | What happens                                                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A write arrives while the server speaks | it leaves at once; nothing is sent or waited for                                                                                                                   |
| A write arrives after a silence         | it waits, under a second                                                                                                                                           |
| A write transaction is open             | the server keeps one request connection for its words until the last such transaction ends (`own-write-room.ts`), so its words never wait for a write's connection |
| A single request connection             | none can be kept: a write still open about half a second after it began is refused, the others are taken as usual (DEC-1676 A6, `API-DB-PROVIDER-044`)             |
| The server's words keep failing         | a write waits up to the request deadline; it is refused only after ten seconds of failed words, and the request is answered `503` with a `Retry-After`             |

The half-second refusal on a single request connection is an error answer the caller may retry
(DEC-1676 A6 point 37, `API-DB-PROVIDER-045`).

**One operating rule.** A server of a release before the one that introduces the cache (0.48)
says nothing, so presence does not cover it. On PostgreSQL the older server is stopped before the
newer one starts on the same database, and the same when rolling back; a rolling deployment is
not used for that one upgrade. Broken, the cost is an answer up to five minutes old, never access
(DEC-1676 Amendment A5; the upgrade guide `src/docs/guides/upgrade-rollback.md`).

**The E2E harness is such a writer.** `executeQuery` writes rows from the test process, so on
PostgreSQL it sends the signed `all` notice after its commit and returns once a second connection
has received it (`specs/fixtures/sql-write-notice.ts`); the database signs the payload itself,
with the expression the engine's triggers use. A spec about an unannounced write opts out with
`{ announce: false }`. Every test has a database of its own, so two tests' servers never hear
each other. Within one test a replacement server boots before the outgoing one stops (unless the
boot passes `stopPreviousFirst`): on the same database the two hear each other for the overlap,
and the replacement keeps nothing until the trust window after the outgoing one stopped. A second
server on demand is the `startPeerServer` fixture
(`docs/architecture/testing-strategy/18-fixture-quick-reference.md`). Detail:
`.claude/rules/data-loading.md` §9.

## Enforcement

| Rule                                                              | Held by                                                                                 | State                                                          |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Every write to an app table announces itself                      | `Change Feed Write Coverage` (`scripts/drift/check-change-feed-write-coverage.ts`)      | enforcing                                                      |
| The key, the order, the floor, the fail-live rule                 | unit tests of `kept-answer.ts`, `read-set-cache-live.ts`, `write-generations.ts`        | built                                                          |
| The closure and every refusal reason                              | unit tests of `answer-read-set-service.ts`                                              | built                                                          |
| The notice's signature, the listener, the heartbeat               | unit tests under `src/infrastructure/server/cache/`, `API-TABLES-WRITE-RECEIPT-019`     | built                                                          |
| A hit costs no data statement, a miss does (the positive control) | `APP-PAGES-READ-SET-CACHE-001` to `-010` (`specs/pages/data-loading/`), both engines    | green                                                          |
| The harness's SQL writes are announced                            | `specs/fixtures/sql-write-notice.test.ts`                                               | built                                                          |
| No cache key in the schema or the environment                     | `Infrastructure Key Census`; DEC-1671 point 3                                           | enforcing                                                      |
| Nothing kept while another server is heard                        | unit tests of `server-presence.ts`; `APP-PAGES-READ-SET-CACHE-011` on `startPeerServer` | built                                                          |
| A server with replicas keeps nothing                              | `APP-SCALING-REPLICAS-012`; unit tests of `read-set-cache-live.ts`                      | green                                                          |
| A server's writes leave only while it is heard                    | unit tests of `own-write-admission.ts`, `server-presence.ts`; `API-DB-PROVIDER-044`     | green (`API-DB-PROVIDER-045` holds the single-connection case) |
| An older release is never run beside this one                     | nothing in the suite can (it needs a released server): the upgrade guide                | an operating rule                                              |
| The store is on                                                   | `READ_SET_CACHE_ENABLED`, a constant; every positive-control spec fails without it      | **on**                                                         |

A route that keeps an answer is a review matter: there are two such files, and the unit tests of
`mayKeep` hold what they may keep.

## Examples

A read that is kept: a signed-in member's pipeline page reads `deals`,
whose `client` lookup reads `companies`. The read set is `{deals, companies}`; a write to either
moves a generation, and her next request misses.

A read that is never kept: the same page when `deals` has a `created-by` column. `mayKeep`
answers `false` from the config (`people`) and every request reads live.

```typescript
// ✅ A route that keeps asks the one program, and hands it the tables the read NAMES
const { answer, from } =
  yield * answerKept({ appName: app.name, app, readKey, fingerprint, tables: [tableName] }, compute)

// ❌ Consulting the store directly: no closure, no catch-up, no generation taken before the read
const kept = yield * (yield * ReadSetCache).lookup(`${tableName}:${readKey}`, tableName)

// ❌ Narrowing the read set to what this read "really" touched
const tables = touchedTablesOf(result) // a read set observed after the fact can forget a table
```

```typescript
// ✅ A spec that seeds by SQL after a page read: nothing to add, the fixture announces
await page.goto('/pipeline')
await executeQuery(`INSERT INTO deals (name) VALUES ('New deal')`)
await page.reload()

// ✅ A spec whose subject is the unannounced write
await executeQuery(`UPDATE deals SET name = 'Renamed'`, [], { announce: false })
```

## Common pitfalls

- **Assuming a hit at once.** A server keeps nothing for about a second after it starts on
  PostgreSQL, and whenever it is not sure it has heard every write. A spec that counts statements
  retries its positive control (write, read, read again) until the repeat costs less, then
  asserts exactly (DEC-1671 Amendment A1 point 17). A criterion about cost states both costs:
  read, and asked again (DEC-1670 Amendment 7).
- **Comparing two requests of one page as equal.** With nothing written in between the second is
  served from memory and costs less, by design.
- **Running an older release beside this one on PostgreSQL**: the operating rule above.
- **Writing around the gated client.** A new PostgreSQL client opened in a server process sends
  its writes unheard by the other servers. Every statement of a server goes through the pool the
  write gate is built over; a census in `own-write-admission.test.ts` counts the database clients
  of `src/` and lists the few command clients outside the gate as reviewed.
- **Adding a field type or a table option without the allow-list.** Nothing breaks: every table
  using it silently reads live. Decide whether a generation follows it, and say why.
- **Writing an app table from a new process with a raw statement.** On PostgreSQL the server then
  serves the old answer for up to five minutes. Write through the announcing primitive and the
  `WriteGenerations` port; `Change Feed Write Coverage` fails a writer that does not.
- **A spec with its own `pg` client.** It is outside `executeQuery`, so its writes are not
  announced; write through the fixture. The files that hold one are listed in
  `.claude/rules/data-loading.md` §9.
- **A switch.** No environment variable, no config key, no per-table opt-out (DEC-1671 point 3,
  ADR-069).

## Related

- [ADR-070](../decisions/070-read-set-cache-and-identity-stamp.md),
  [ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md),
  [ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md)
- [page-data-plan.md](./page-data-plan.md), [write-refresh-contract.md](./write-refresh-contract.md),
  [declarative-read-models.md](./declarative-read-models.md)
