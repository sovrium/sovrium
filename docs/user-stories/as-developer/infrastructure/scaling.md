# Running at Scale

> **Feature Area**: Infrastructure / Persistence - Scaling
> **Schema**: `src/domain/models/process-env/database/database-replicas.ts` (`DatabaseReplicasEnvSchema`) + `src/domain/models/process-env/database/database-dialect.ts` (`DATABASE_POOL_MAX`)
> **E2E Specs**: `specs/infrastructure/scaling.spec.ts`
> **Decision**: DEC-1539 point 2 and its Amendments A1 to A5

---

## Overview

A Sovrium app is one binary over one database. When its readers outgrow one PostgreSQL server, the operator adds what PostgreSQL already offers, in the environment and nowhere else: read replicas beside the primary and connection pools sized to the server. Nothing here is written in the app's configuration, and nothing changes over HTTP; the machines themselves are the operator's (or Sovrium Cloud's).

---

## US-INFRASTRUCTURE-SCALING: Read replicas and pool sizes set in the environment

**As a** developer operating a Sovrium app on PostgreSQL,
**I want to** send the reads of anonymous and read-only traffic to read replicas, and size every pool and timeout from the environment,
**so that** a busy public site stops loading the primary, while a person who just saved a record always sees it.

### How It Works

| Variable                             | Default      | What it does                                                                                                                                                                                     |
| ------------------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_READ_REPLICA_URLS`         | unset        | Comma-separated `postgres://` or `postgresql://` URLs, eight at most, each a database holding the primary's data                                                                                 |
| `DATABASE_POOL_MAX`                  | 10           | The instance's whole connection budget; with replicas, the primary keeps half, rounded up, and the replicas share the rest                                                                       |
| `DATABASE_POOL_IDLE_TIMEOUT_SECONDS` | the driver's | A connection that serves requests is closed once idle that long; on PostgreSQL the instance keeps the one connection that hears what other processes write                                       |
| `DATABASE_STATEMENT_TIMEOUT_MS`      | the deadline | Unset, a request's reads stop at its own deadline (DEC-1769); set, every statement of a request, on the primary and on a replica, is cancelled past that time; migrations and backups are exempt |
| `DATABASE_REPLICA_MAX_LAG_SECONDS`   | 5            | A replica further behind than this is left out until it catches up; an integer from 1 to 60                                                                                                      |
| `DATABASE_READ_YOUR_WRITES_SECONDS`  | 10           | How long a caller who wrote reads the primary; an integer from 1 to 300, at least `DATABASE_REPLICA_MAX_LAG_SECONDS`                                                                             |

1. **Which reads go to a replica.** A `GET` or `HEAD` request outside `/api/auth/`, `/api/admin/`, `/api/automations/` and `/fn/` that carries no read-your-writes marker reads a healthy replica. Sign-in, the session check, automation runs, migrations and everything inside a transaction read the primary. Writes never touch a replica: the replicas are a separate read layer, never a second road for writes. Once a request has written, the rest of it reads the primary, and work it starts that outlives it (a background run, a deferred event, a cache it fills) reads the primary too.
2. **Permissions are decided on the primary.** Every read that decides whether a caller may see or do something reads the primary: the caller's role, team and group memberships, table, field and record grants, an API key and its scopes, an invitation and the session. With read replicas, what a page or a list shows may be up to `DATABASE_REPLICA_MAX_LAG_SECONDS` old; who may see it is always decided from the primary, so a person whose role was lowered or who was removed is refused at once. Only reads of the app's own tables go to a replica: a statement naming any other schema (`auth`, `system`, `drizzle`) or a database catalog runs on the primary, so everything the engine keeps for itself (accounts and sessions, links, form and signature state, automation runs, the search index, files) is read there. A row rule on the record's own fields is read with the record and may be as old as it; a row rule that reads another table, through a relationship, is read on the primary, like a role or a grant.
3. **Read your writes.** A request that wrote to the database and succeeded (sign-up, sign-in and accepting an invitation included) is answered with an `HttpOnly` cookie and the same value in a `Sovrium-Read-After` header, signed with a key derived from the app's auth secret for this purpose alone and valid for `DATABASE_READ_YOUR_WRITES_SECONDS`; a request that wrote nothing gets none. On a secure posture the cookie is `__Host-sovrium_read_after` (`Secure`, `Path=/`, no `Domain`), on a loopback development server `sovrium_read_after`. When the request carried a session, the marker is bound to it and honoured only with that session. While a request presents a valid marker (the cookie, or the header for a client that keeps no cookies), it reads the primary. The marker is carried by the caller, never kept in the process, so every web process of the app honours it. A forged, expired or foreign marker is ignored: its holder reads the replica.
4. **Healthy replicas.** A replica need not be a standby: a logical-replication subscriber is a primary of its own, and a database not in recovery is taken as current. A standby is current when the WAL it has replayed reaches the WAL it has received and its WAL receiver is streaming; otherwise its lag is the time since its last replayed transaction, a lag above `DATABASE_REPLICA_MAX_LAG_SECONDS` leaves it out, and a standby reporting neither is left out. A replica is left out until its first probe: the start probes every replica once before the server listens, each probe bounded by 3 seconds. With no healthy replica, the primary answers. A replica's absence is never an error answered to a caller.
5. **Which failures fall back.** A read a replica fails is answered by the primary only when the failure is the replica's: a connection that cannot open or was lost, a server shutting down, or a schema the replica does not hold yet (an unknown table, column or function); the replica is then left out until a probe finds it answering. A replica refusing a statement as not read-only, or cancelling it for a conflict with recovery, sends that one read to the primary and stays in rotation. Every other error (a data error, a statement timeout, a permission refused) is the caller's answer, as the primary would have given it, and leaves the replica in rotation. A read a replica has not answered within 3 seconds asks whether the replica still answers, on a connection its pool keeps for that and within the same 3 seconds: a replica that answers keeps the read, which waits for it and is never run again on the primary, and stays in rotation; a replica that does not is left out until a probe finds it answering, and the pool the read was sent on is closed so every read waiting on it is answered by the primary, once; the same happens when a probe goes unanswered (DEC-1539 Amendment A5 point 1). Each replica connection opens with `default_transaction_read_only = on` where the replica accepts startup parameters.
6. **One budget.** `DATABASE_POOL_MAX` stays the number of connections the instance may hold at any instant (`US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-005`): with replicas, the primary keeps half of it, rounded up, and the replicas share the rest, at least two connections each: each replica keeps one of its connections for its health checks, so a check never queues behind the reads it judges. A total below the existing minimum plus two per replica stops the start with a message naming the minimum (DEC-1539 Amendment A5 point 1).
7. **Refusals at start.** Replicas on SQLite stop the start, naming `DATABASE_URL`: replicas are PostgreSQL only. A replica URL that is not `postgres://` or `postgresql://`, more than eight replicas, or a value of any variable above that is not a positive integer or lies outside its bounds stops the start, naming the variable; a read-your-writes window shorter than the lag ceiling stops it naming both. A refused replica is named by its position in the list, never written back, since a URL carries a password.
8. **The statement timeout behind a pooler.** `DATABASE_STATEMENT_TIMEOUT_MS` is sent as a startup parameter only to a database seen to accept startup parameters (the probe the runtime settings use). Where it is not, the start prints one warning naming the variable and saying to set `statement_timeout` on the pooler or on the database role, and goes on.
9. **A slow read is not a silent replica.** A read with no answer after 3 seconds asks whether its replica still answers, on the pool the read was sent on and within the same 3 seconds. A replica that answers is alive: the read waits for it, up to `DATABASE_STATEMENT_TIMEOUT_MS` when one is set, is never run again on the primary, and the replica stays in rotation with its pool open. A replica that does not answer is left out until a probe finds it answering, the pool the read was sent on is closed (and no other), and every read waiting on that pool is answered by the primary, once (DEC-1539 Amendment A5 points 1 and 3).
10. **Which statements a replica may answer** is read from the statement in one pass, left to right, knowing when it is inside a quoted name, a string or a comment; a statement holding an `E'…'` string, a dollar-quoted string or anything else the reading does not model stays on the primary (A5 point 2).
11. **Nothing is kept between requests.** A server with read replicas keeps no answer in memory: a table's figure and a page's reads are made on every request, on a replica or on the primary by the rules above (DEC-1676 amendment A4 point 25).

### Unit contracts

These hold in the implementation's unit tests, where the end-to-end harness cannot reach:

- **Lag.** A standby whose replayed WAL is behind its received WAL and whose last replayed transaction is older than the ceiling is left out of the rotation, and comes back once it is under it; a standby that has replayed everything it received while streaming is current on a quiet primary; a standby reporting no replay at all is left out; a replica answering `pg_is_in_recovery() = false` is taken as current. (Needs a real streaming standby. The probe's verdict, `replicaHealthOf`, is held in `replica-pool.test.ts`.)
- **Which failures fall back.** A connection-class failure or an unknown table, column or function falls back and leaves the replica out; a read-only refusal (`25006`) or a recovery conflict (`40001`) falls back and leaves it in; any other error is raised. (`replicaFailureAction`, in `replica-pool.test.ts`; end to end, `APP-SCALING-REPLICAS-008`.)
- **A replica that stops answering.** A read sent to a replica that keeps its connection open and answers nothing, read or check, is answered by the primary within 6 seconds, the replica is left out, and its pool is closed so the reads still waiting on it are released; a probe that goes unanswered closes the pool too. (Needs a standby that can be frozen without closing its connections. `readWithFallback` and `probeReplica` are held in `replica-pool.test.ts`.)
- **The marker's key and binding.** A marker signed with the raw auth secret is not valid; a marker issued with one session is not valid with another. (In `read-after-marker.test.ts`.)
- **Within one request.** After a statement that writes, the rest of the request reads the primary. (Needs a route whose `GET` writes, which the engine does not expose.)
- **Behind a pooler.** With a PgBouncer in front of the primary, the start succeeds and warns about `DATABASE_STATEMENT_TIMEOUT_MS`. (Needs a PgBouncer in the harness.)
- **Two web processes.** A marker issued by one web process sends the next read to the primary in another process of the same app. (Needs two processes over one database.)
- **Statement timeout.** Every request connection opened by the pools carries `statement_timeout` set to `DATABASE_STATEMENT_TIMEOUT_MS`; the migration client does not.
- **Problem reports.** `sovrium report` removes every replica address, and for each one its password on its own (as written in the address and decoded) and the percent-encoded form of the address, wherever they appear in the report. (In `src/domain/kernel/url/issue-report-failure.test.ts`.)
- **A slow read on a live replica** (A5 point 1). A read past the deadline on a replica that answers its health check at once is answered by the replica, the primary is never asked, and the replica keeps its place and its pool. (In `replica-pool.test.ts`; end to end, `APP-SCALING-REPLICAS-011`.)
- **A late timeout closes its own pool** (A5 point 3). A read that times out after a probe has opened a new pool closes the pool it was sent on, never the new one. (In `replica-pool.test.ts`.)
- **One reading of a statement** (A5 point 2). A quoted name holding `--`, `/*` or `'` does not hide a join to `auth` or `system`; a statement holding an `E'…'` or a dollar-quoted string stays on the primary; a positional parameter `$1` and a plain string are still read. (Cases in `access-statement.test.ts`.)
- **A password found alone** (A5 point 4). Under 8 characters it is not searched for on its own, so the word stays readable elsewhere in the report; from 8 it is removed where it stands as a word of its own, not inside another word. (Cases in `src/domain/kernel/url/issue-report-failure.test.ts`.)
- **Parsing.** Each variable of the table decodes to its positive integer or its URL list, and anything else is a refusal naming the variable; the refusal message of a malformed replica URL contains neither its user nor its password.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                         | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SCALING-REPLICAS-001        | With a read replica set, an anonymous read is answered from the replica, while signing up and signing in work against the primary                                                                 | ✅     |
| APP-SCALING-REPLICAS-002        | A signed-in person reads the replica until they write, reads their own write from the primary for the read-your-writes window, then reads the replica again                                       | ✅     |
| APP-SCALING-REPLICAS-003        | With a replica set, the primary and the replica together never hold more connections than `DATABASE_POOL_MAX`, and the replica holds some                                                         | ✅     |
| APP-SCALING-REPLICAS-004        | A replica set beside a SQLite database stops the start naming `DATABASE_URL`, and a replica URL that is not PostgreSQL stops it naming `DATABASE_READ_REPLICA_URLS` without printing its password | ✅     |
| APP-SCALING-REPLICAS-005        | With `DATABASE_POOL_IDLE_TIMEOUT_SECONDS` set, the connections that serve requests are closed once idle that long, and the instance keeps only the one that hears what other processes write      | ✅     |
| APP-SCALING-REPLICAS-006        | A member whose role was lowered on the primary is refused a table the old role could read at once, even while the replica still holds the old role                                                | ✅     |
| APP-SCALING-REPLICAS-007        | A lag ceiling above 60 seconds stops the start naming `DATABASE_REPLICA_MAX_LAG_SECONDS`, and a read-your-writes window shorter than the ceiling stops it naming both variables                   | ✅     |
| APP-SCALING-REPLICAS-008        | A read that fails on the replica with an error of its data is answered with that error and not run again on the primary, and the replica keeps answering the next reads                           | ✅     |
| APP-SCALING-REPLICAS-009        | A short link switched off from the console on the primary answers `410` at once, even while the replica holds no such switch                                                                      | ✅     |
| APP-SCALING-REPLICAS-010        | A person removed from a crew on the primary stops listing the crew's shifts at once, under a row rule that reads the crew's members, even while the replica still lists them                      | ✅     |
| APP-SCALING-REPLICAS-011        | A read a healthy replica answers after the 3-second deadline is answered by the replica, not run again on the primary, and the replica keeps answering the next reads                             | ✅     |
| APP-SCALING-REPLICAS-012        | With a read replica set, a table's figure is read from the replica on every request: a product the replica gains is counted by the very next request                                              | ✅     |
| APP-SCALING-REPLICAS-REGRESSION | An operator adds a read replica, and anonymous reads leave the primary while every writer reads their own writes                                                                                  | ✅     |

### Implementation References

- Environment: `src/domain/models/process-env/database/database-replicas.ts` (the schema), `src/domain/models/process-env/database/database-dialect.ts` (`resolveDatabasePoolMax`)
- Pools: `src/infrastructure/database/drizzle/db-bun.ts`, `src/infrastructure/database/sql/postgres-client-options.ts`
- Boot checks: `src/application/use-cases/server/validate-boot-environment.ts`
- E2E Specs: `specs/infrastructure/scaling.spec.ts`

### Related stories

- `US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-005`: one PostgreSQL connection budget per instance

---

## Coverage Summary

| User Story                | Title                                               | Spec Count               | Status   |
| ------------------------- | --------------------------------------------------- | ------------------------ | -------- |
| US-INFRASTRUCTURE-SCALING | Read replicas and pool sizes set in the environment | 11 @spec + 1 @regression | Complete |
