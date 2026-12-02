# Environment Variables: Database

> Choose SQLite or PostgreSQL with `DATABASE_URL`, size the connection pool, add read replicas, and upgrade old timestamp columns.

Unset, the app runs on SQLite in the data directory. Set `DATABASE_URL` to a PostgreSQL address to use PostgreSQL.

```bash
DATABASE_URL=postgresql://user:password@localhost:5432/dbname
DATABASE_POOL_MAX=10
```

| Variable                                  | Default        | Description                                                                                  |
| ----------------------------------------- | -------------- | -------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                            | unset (SQLite) | Connection string; the scheme selects the engine                                             |
| `DATABASE_POOL_MAX`                       | `10`           | Most PostgreSQL connections one instance holds at once, replicas included; ignored by SQLite |
| `DATABASE_READ_REPLICA_URLS`              | unset          | Comma-separated PostgreSQL read replicas, eight at most; refused on SQLite                   |
| `DATABASE_REPLICA_MAX_LAG_SECONDS`        | `5`            | A replica further behind than this is left out until it catches up; 1 to 60                  |
| `DATABASE_READ_YOUR_WRITES_SECONDS`       | `10`           | How long a caller who wrote reads the primary; 1 to 300, at least the lag ceiling            |
| `DATABASE_POOL_IDLE_TIMEOUT_SECONDS`      | `20`           | A pooled connection idle this long is closed                                                 |
| `DATABASE_STATEMENT_TIMEOUT_MS`           | none           | A request's statement running longer is cancelled; migrations and backups are exempt         |
| `DATABASE_TABLE_ACCESS_METHOD`            | server default | PostgreSQL table access method every table Sovrium creates is placed in; ignored by SQLite   |
| `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` | `10000`        | Most milliseconds one statement on an outside database a table reads may run; 1000 to 60000  |

| Value                                               | Engine                                                      |
| --------------------------------------------------- | ----------------------------------------------------------- |
| Unset or empty                                      | SQLite at `<data dir>/database.db`, the zero-config default |
| `postgresql://user:pass@host:5432/db`               | PostgreSQL; `postgres://` is equally accepted               |
| `file:./data/app.db`, `sqlite:./app.db`, `:memory:` | SQLite at that path; `:memory:` is ephemeral                |

An unrecognised scheme fails at startup. A bare path is refused: prefix it with `file:`.

## Table storage and outside sources

New tables use the access method you name. Statements on an outside database a table reads are cancelled past the timeout, and the caller is told the source is unavailable.

```bash
DATABASE_TABLE_ACCESS_METHOD=orioledb          # unset: the server's default
SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS=20000  # unset: 10000
```

:::details When these values do not apply

- **An existing table keeps its access method.** Moving it rewrites every row under an exclusive lock: run `ALTER TABLE … SET ACCESS METHOD` yourself in a maintenance window.
- **A method the server does not provide** stops the start before any table is created, naming the variable and the method.
- **A statement timeout below 1000**, or not a whole number, leaves the default of 10000. A value above 60000 is lowered to 60000.

:::

## Sizing the pool

`DATABASE_POOL_MAX` is the instance's whole PostgreSQL footprint: request connections, one for migrations and maintenance, and one per AI listener. Size a role's `CONNECTION LIMIT` or the server's `max_connections` from it. The minimum is 2, plus one per AI compute or knowledge listener; a smaller value stops the start, naming the minimum.

:::details Connections a PostgreSQL server keeps for itself

- **Change feed.** A server keeps one connection to hear what `sovrium seed` and `sovrium import --apply` write while it runs. It counts against `DATABASE_POOL_MAX` and opens only from 3 up, plus one per AI listener and two per read replica. Below that the server says so once and reads every answer from the database.
- **Open writes.** While a write is open, a server holds one request connection to tell the other servers of its database. With a single request connection left (2 or 3, plus one per AI listener, more with replicas) it refuses a write still open about half a second after it began. Give it 4 or more, plus one per AI listener, for longer writes.

:::

Sovrium turns PostgreSQL's JIT off on its connections. Behind a pooler that refuses the setting, such as a stock PgBouncer, it logs a warning and leaves JIT to the server.

## Read replicas, on PostgreSQL

```bash
DATABASE_READ_REPLICA_URLS=postgresql://app:secret@replica-1:5432/app,postgresql://app:secret@replica-2:5432/app
```

Replicas are standbys or logical subscribers holding the primary's data. `GET` and `HEAD` requests read the app's own tables from a healthy replica, so a page may be up to `DATABASE_REPLICA_MAX_LAG_SECONDS` old.

Everything else stays on the primary: writes, sign-in and sessions, `/api/auth/` and `/api/admin/`, automation starts, and every read of roles, grants, API keys, invitations and the engine's own tables. Permissions are always current.

After a successful write, the caller reads the primary for `DATABASE_READ_YOUR_WRITES_SECONDS`. A signed marker carries this, as a cookie (`__Host-sovrium_read_after`, or `sovrium_read_after` on loopback) and a `Sovrium-Read-After` header, honoured on every instance sharing the auth secret.

With replicas, the primary keeps half of `DATABASE_POOL_MAX`, rounded up; each replica gets at least two connections, so the minimum grows by two per replica.

:::details How replicas are checked and failed over

- **At start**, each replica is probed within 3 seconds; one that does not answer is named by position and left out until it does.
- **Lag**: a standby is current when it has replayed what it received and is streaming; otherwise it is left out once its last replay is older than the ceiling. A standby reporting neither is left out. A logical subscriber counts as current.
- **Failures that are the replica's** (connection lost or refused, shutdown, missing schema, not read-only, a recovery conflict, an idle timeout) send the read to the primary. Other errors (data errors, timeouts, permissions) answer the caller.
- **A slow read** over 3 seconds triggers a health check: if the replica answers, the read waits, up to `DATABASE_STATEMENT_TIMEOUT_MS`; if not, it is left out and waiting reads go to the primary.
- **Connection settings**: replicas open read-only, on the `public` search path, with `standard_conforming_strings` on. A replica whose pooler or role cannot use those is left out, with a warning naming the setting.
- **Markers**: a marker issued to a session is honoured only with that session. A forged, expired or foreign one is ignored.
- **Row rules** on the record's own fields are read with the record; a rule reading another table is read on the primary.
- **Refused at start**: a replica URL that is not `postgres://` or `postgresql://` (named by position, never printed), more than eight replicas, a pool setting that is not a whole number above zero, or replicas on SQLite.
- **`DATABASE_STATEMENT_TIMEOUT_MS`** is sent as `statement_timeout` where the database accepts settings at connection time. Behind a pooler that refuses it, a warning says to set it on the pooler or role.

:::

## Upgrading timestamp columns, on PostgreSQL

An explicit `created-at`, `updated-at` or `deleted-at` field now creates a `timestamptz` column. Columns from older versions stay `timestamp` until you convert them.

| Variable                                     | Default | Description                                                   |
| -------------------------------------------- | ------- | ------------------------------------------------------------- |
| `DATABASE_TIMESTAMPTZ_MIGRATION`             | off     | `on` converts those columns on the next start                 |
| `DATABASE_TIMESTAMPTZ_MIGRATION_ACK_NON_UTC` | off     | `1` allows the conversion when the database's zone is not UTC |

While off, every start warns once per column and changes nothing; both types read the same through the API. On, each table is rewritten under an exclusive lock, so plan a maintenance window for large tables.

:::details When the conversion aborts or shifts instants

Instants are preserved only if the database's zone never changed. If that zone is not UTC, the start aborts, naming it. Two cases cannot be checked: a zone changed in the past, and the repeated hour when daylight saving ends, where up to an hour of rows a year may land an hour off. Set the acknowledgement to proceed, or pin the database to UTC first.

:::
