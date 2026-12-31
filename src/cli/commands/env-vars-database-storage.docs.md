# Environment Variables: Table Storage

> Place new PostgreSQL tables in another access method, bound statements on an outside database a table reads, and upgrade old timestamp columns.

Use when the person asks: "use OrioleDB for my tables", "the outside database is slow and pages hang", "the server warns about timestamp columns", "convert my dates to timestamptz".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
DATABASE_TABLE_ACCESS_METHOD=orioledb          # unset: the server's default
SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS=20000  # unset: 10000
DATABASE_TIMESTAMPTZ_MIGRATION=on              # once, in a maintenance window
```

## Constraints on storage and sources

- `DATABASE_TABLE_ACCESS_METHOD` (default: the server's): the PostgreSQL table access method every table Sovrium creates is placed in. Ignored by SQLite. A method the server does not provide stops the start before any table is created, naming the variable and the method.
- An existing table keeps its access method. Moving it rewrites every row under an exclusive lock: run `ALTER TABLE … SET ACCESS METHOD` yourself in a maintenance window.
- `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` (default `10000`, 1000 to 60000): the most milliseconds one statement on an outside database a table reads may run. Past it the statement is cancelled and the caller is told the source is unavailable.
- A timeout below 1000, or not a whole number, leaves the default of 10000. A value above 60000 is lowered to 60000.

## Constraints on timestamp columns, on PostgreSQL

- An explicit `created-at`, `updated-at` or `deleted-at` field creates a `timestamptz` column. Columns from older versions stay `timestamp` until you convert them.
- `DATABASE_TIMESTAMPTZ_MIGRATION` (default off): `on` converts those columns on the next start. While off, every start warns once per column and changes nothing; both types read the same through the API.
- On, each table is rewritten under an exclusive lock: plan a maintenance window for large tables.
- Instants are preserved only if the database's zone never changed. If that zone is not UTC, the start aborts, naming it.
- `DATABASE_TIMESTAMPTZ_MIGRATION_ACK_NON_UTC` (default off): `1` allows the conversion when the database's zone is not UTC.
- Two cases cannot be checked: a zone changed in the past, and the repeated hour when daylight saving ends, where up to an hour of rows a year may land an hour off. Set the acknowledgement to proceed, or pin the database to UTC first.

## Prove it live

After a start with `DATABASE_TIMESTAMPTZ_MIGRATION=on`, the next start prints no timestamp-column warning, and `\d <table>` in `psql` shows `timestamp with time zone`.
