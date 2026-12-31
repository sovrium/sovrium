# Database Infrastructure

> SQLite as the zero-config default, PostgreSQL through `DATABASE_URL`, the embedded data directory, and the standalone binary that bundles it all.

Use when the person asks: "where is my data stored", "switch to PostgreSQL", "move the data folder", "my database is full and writes fail".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Choose the database

```bash
export DATABASE_URL="postgresql://user:password@db.example.com:5432/crm"   # unset: SQLite
export SOVRIUM_DATA_DIR=/var/lib/crm                                       # default ./.sovrium
```

With no `DATABASE_URL`, Sovrium creates `./.sovrium/database.db` on first start and runs every core feature on it: tables, sign-in, records, migrations and forms. The banner prints `Database: SQLite (<absolute path>)`. A `postgresql://` URL connects to PostgreSQL, prints `Database: PostgreSQL`, and creates no SQLite file.

## Constraints on `DATABASE_URL`

- `postgres://…` or `postgresql://…`: PostgreSQL at that URL. Every app on PostgreSQL needs the `vector` extension (pgvector 0.5.0 or later) available on the server, whatever the app declares. Without it the start stops with `extension "vector" is not available`. Sovrium enables it at the first start; when the role in `DATABASE_URL` may not create extensions, an administrator runs `CREATE EXTENSION vector;` in that database first.
- PostgreSQL 15 or later. On an older one the start names the version it found, writes nothing in the database and exits 1: upgrade the database first. To read yours: `psql "$DATABASE_URL" -c 'SHOW server_version'`.
- Unset or empty: SQLite at `./.sovrium/database.db`, the zero-config default.
- `file:./x.db` or `file:/abs.db`: SQLite at the resolved path. `sqlite:./x.db` or `sqlite:///abs.db` is an alias for the same file.
- `:memory:`: ephemeral SQLite, dialect-level only, not a full deployment target.
- Anything else (a bare path, `mysql://` …) throws `Unsupported DATABASE_URL scheme: …` at boot. Prefix a bare file path with `file:`.
- A few features need PostgreSQL, such as vector-backed semantic search. On SQLite they answer `501` with `requires-postgres`. Switch to PostgreSQL to use them, with no config change.

## Constraints on the data directory

- `SOVRIUM_DATA_DIR` (default `./.sovrium`) is the root for the SQLite file, lock files, the encryption key and local storage.
- Only the service account can read the data directory and the database files.
- SQLite, like local file storage and a local AI model, is the default because you opt into a managed service, never out of one.

## Constraints when a managed PostgreSQL runs out of disk

- The provider keeps the database reachable but makes every transaction read-only: writes fail with `cannot execute INSERT in a read-only transaction` while reads go on.
- Sovrium's scheduled clean-ups (activity-log retention, table `retention`, run history, form drafts, the webhook outbox) still run and free space. Each logs what it deleted; one the server still refuses is logged and retried at its next tick.
- Growing the volume is up to you.

## One binary

Sovrium ships as one executable that needs no Bun or Node.js on the host. It carries the CLI, the migrations for both databases, the browser scripts, the templates and example configs, the CSS engine and this manual. It behaves the same from any working directory.

## Prove it live

`sovrium start app.yaml` prints `Database: SQLite (<absolute path>)` or `Database: PostgreSQL` in its startup banner.

## Next

- **Static Page Cache**: pages served from memory to visitors.
- **Answers Kept Between Writes**: signed-in reads kept until a write.
- **Memory in a Small Container**: sizing the heap and the cache.
- **Environment Variables: Database**: every database variable.
- **Schema Migrations**: the migration sets each dialect applies.
