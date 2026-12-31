# Environment Variables: Database Pool

> Size how many PostgreSQL connections one instance holds, and how many reads run at once on SQLite.

Use when the person asks: "Postgres says too many connections", "how many connections does the app need", "saves wait while reports run", "the server uses too much memory on SQLite".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
DATABASE_POOL_MAX=10                   # PostgreSQL
DATABASE_POOL_IDLE_TIMEOUT_SECONDS=20
DATABASE_SQLITE_READERS=3              # SQLite
```

## Constraints on PostgreSQL

- `DATABASE_POOL_MAX` (default `10`): the instance's whole PostgreSQL footprint, replicas included: request connections, one for migrations and maintenance, and one per AI listener. Size a role's `CONNECTION LIMIT` or the server's `max_connections` from it. Ignored by SQLite.
- The minimum is 2, plus one per AI compute or knowledge listener; a smaller value stops the start, naming the minimum. With read replicas, the minimum grows by two per replica.
- Request connections serve every statement in the order it arrives, saves included: when slow reads hold them all, a save waits for one, at most until those reads reach their deadline (`DATABASE_STATEMENT_TIMEOUT_MS`, or the request's own). `db_pool_waiting` counts the statements waiting.
- `DATABASE_POOL_IDLE_TIMEOUT_SECONDS` (default `20`): a pooled connection idle this long is closed.
- Sovrium turns PostgreSQL's JIT off on its connections. Behind a pooler that refuses the setting, such as a stock PgBouncer, it logs a warning and leaves JIT to the server.

## Constraints on connections the server keeps

- Change feed: one connection hears what `sovrium seed` and `sovrium import --apply` write while the server runs. It counts against `DATABASE_POOL_MAX` and opens only from 3 up, plus one per AI listener and two per read replica. Below that the server says so once and reads every answer from the database.
- Open writes: while a write is open, the server holds one request connection to tell the other servers of its database. With a single request connection left (2 or 3, plus one per AI listener, more with replicas) it refuses a write still open about half a second after it began. Give it 4 or more, plus one per AI listener, for longer writes.
- Automation runs: while a run's record write lasts more than a few seconds, the renewal of the run's hold waits beside it on a second connection; allow up to two connections per run writing at once.

## Constraints on SQLite

- `DATABASE_SQLITE_READERS` (default: the machine's cores less one, at least 2 and at most 4): how many reads start at once, each on a read-only connection of its own. A whole number from 1 to 64; any other value stops the start. Ignored by PostgreSQL.
- Each reader holds about 22 MB, about 40 MB once it has read a large result; while reads are set aside, up to twice that many readers are open. Past the number, a read waits for a free reader inside its turn.
- While a long read runs under heavy writes, the database's `-wal` file grows (about 84 MB during a 3 to 4 s read) and shrinks once the read ends.

## Prove it live

On PostgreSQL, `SELECT count(*) FROM pg_stat_activity WHERE usename = 'app'` never exceeds `DATABASE_POOL_MAX` while the app serves pages.
