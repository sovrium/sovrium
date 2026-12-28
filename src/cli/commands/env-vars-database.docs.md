# Environment Variables: Database

> Choose SQLite or PostgreSQL with `DATABASE_URL`, and bound how long a request's statement may run.

Use when the person asks: "use PostgreSQL", "where is my data stored", "move from SQLite to Postgres", "slow pages time out".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
DATABASE_URL=postgresql://app:secret@db.internal:5432/crm
DATABASE_STATEMENT_TIMEOUT_MS=15000
```

## Constraints on `DATABASE_URL`

- Unset or empty: SQLite at `<data dir>/database.db`, the zero-config default.
- `postgresql://user:pass@host:5432/db`: PostgreSQL; `postgres://` is equally accepted. Every app on PostgreSQL needs the `vector` extension (pgvector 0.5.0 or later) available on the server, whatever the app declares. Without it the start stops with `extension "vector" is not available`.
- `file:./data/app.db`, `sqlite:./app.db` or `:memory:`: SQLite at that path; `:memory:` is ephemeral.
- An unrecognised scheme fails at startup. A bare path is refused: prefix it with `file:`.
- Pool size, SQLite readers, replicas, table storage and timestamp upgrades are on **Env Vars: Database Pool**, **Env Vars: Read Replicas** and **Env Vars: Table Storage**.

## Constraints on stopping a read

- `DATABASE_STATEMENT_TIMEOUT_MS` (default: the request's deadline): a request's statement running longer is cancelled; migrations and backups are exempt.
- Unset, a read stops at its request's deadline (`API_TIMEOUT_MS`, or the route's own) and the caller gets `504 GATEWAY_TIMEOUT`. Set it to bound statements in the database instead, shorter or longer.
- It is sent as `statement_timeout` where the database accepts settings at connection time. Behind a pooler that refuses it, a warning says to set it on the pooler or role.
- A reader who closes the connection stops their read. A write that has started always completes.

## Constraints on SQLite reads

- A running statement cannot be stopped, but nothing waits for it. A reader who leaves is answered nothing; past the deadline the caller gets `504 GATEWAY_TIMEOUT` at the deadline.
- The read's reader is set aside and replaced at once, so the next read is served while it finishes; `db_statement_abandoned` counts it until it ends, and it still uses a CPU core meanwhile.
- At most `DATABASE_SQLITE_READERS` readers are set aside. Past that, a read that outlives its request keeps its reader until a set-aside slot frees, then moves there and its reader is replaced.
- Once every reader is held, a new read is answered `503` with `Retry-After`. A read still waiting for a reader is dropped. A write always completes.

## Prove it live

`sovrium start` with a PostgreSQL `DATABASE_URL` creates the app's tables in that database (`\dt` in `psql` lists them), and `/api/health` answers `200`.
