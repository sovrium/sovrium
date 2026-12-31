# Retool Database (import source, tables)

Pins what `sovrium import` reads from a Retool Database: it is a managed PostgreSQL database, so
the contract is PostgreSQL's own (`information_schema` views, `pg_dump`, `COPY`), reached through
the connection URL Retool shows to admins of cloud-hosted organizations.

- **Kind**: tables.
- **Fetch surface**: a PostgreSQL connection URL (`postgresql://...`), not HTTP. The fetcher runs
  read-only queries against `information_schema.columns`, `table_constraints`,
  `key_column_usage` and `constraint_column_usage` (schema), then `COPY ... TO STDOUT` or
  `SELECT *` per table (data). Only Retool admins can see the URL; it is cloud-hosted only.
- **Offline fallback**: per-table CSV export from the Retool Database editor (goes through
  `../../csv-xlsx/2026-10-19/`), or a `pg_dump` file the user produced with the same URL.
- **E2E substitute**: no fake vendor server (the fetch is a Postgres URL). A spec opts in with
  `startRetoolDatabaseFixture()` (`specs/fixtures/retool-database.ts`): it creates a scratch
  database on the test PostgreSQL container, loads `samples/pg-dump-schema-only.synthetic.sql`,
  inserts `samples/rows.synthetic.json` and sets `SOVRIUM_IMPORT_RETOOL_DB_URL` until `close()`.
  Unit tests read the `information_schema` rows pinned as JSON arrays (one object per row, as a
  Postgres driver returns them).
- **Samples**: all synthetic, two tables (`customers`, `orders`) with serial and uuid keys, text,
  text[], varchar(n), numeric(p,s), boolean, date, timestamptz, jsonb, a UNIQUE and a FOREIGN KEY.

Page contracts: [`../../../design-system-adapters/retool/classic-2026-10-19/`](../../../design-system-adapters/retool/classic-2026-10-19/facts.md)
(Retool classic apps; it holds no Retool Database fact, and this folder repeats none of its facts).
