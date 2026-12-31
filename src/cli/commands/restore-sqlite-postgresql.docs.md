# Move From SQLite to PostgreSQL

> Restore a SQLite backup into an empty PostgreSQL database: the schema built, every row copied in one transaction, ids and credentials kept.

Use when the person asks: "switch my app to PostgreSQL", "we outgrew SQLite", "move the database to our managed Postgres".

## Operation

Take a backup, then restore it with `DATABASE_URL` naming an empty PostgreSQL database. The summary reads `Database: SQLite backup → PostgreSQL`.

```bash
sovrium backup app.yaml --output /backups/atelier.tar.gz
DATABASE_URL=postgres://atelier@db.internal/atelier sovrium restore /backups/atelier.tar.gz
```

- Restore migrates the SQLite copy, builds the PostgreSQL schema as `sovrium migrate` does, and copies every row in one transaction.
- Ids are kept, instants read as UTC, and numbering continues after the highest id.
- Encrypted credentials decrypt with the restored key; sessions survive only with the same `AUTH_SECRET`.
- A UUID stored by an older engine as 32 hex characters comes back in its 8-4-4-4-12 form: in its key, every link to the record, and wherever Sovrium names it (history, search, comments, approvals, access grants, notifications, form submissions, favorites). Your app's own tables are copied exactly as they were.
- The schema build runs in a child process that gets only the database URL, scratch directories and `PATH`, `HOME`, `TMPDIR`, `TZ`, `LANG`, `DATABASE_POOL_MAX` and `NODE_EXTRA_CA_CERTS`.

## Where the uploads go

- No `STORAGE_PROVIDER`: into the database, in the same transaction. The summary reads `Storage: 3 files (PostgreSQL database)`.
- `STORAGE_PROVIDER=local`: under `STORAGE_LOCAL_DIRECTORY`, after the copy commits.
- `STORAGE_PROVIDER=s3`: into the local folder, with a warning that nothing was uploaded to the bucket.

## Constraints

- The PostgreSQL server must be version 15 or later. An older one is refused, and the database is left empty.
- The PostgreSQL server needs the `vector` extension, as for every app on PostgreSQL: see **Connect Sovrium to PostgreSQL**.
- A non-empty database (any table, view or sequence) is refused even with `--force`: `Error: DATABASE_URL names a PostgreSQL database that is not empty (it holds 1 table, among them public.legacy_invoices) — nothing was restored.` Create a new, empty database, point `DATABASE_URL` at it, and restore again.
- A config written as code (`.ts`, `.mts`, `.js`, `.mjs`) is refused before anything runs: `Error: The backup's config project/app.ts is code, and a SQLite backup is restored into PostgreSQL only from a YAML or JSON config — nothing was restored.` Restore into SQLite first (unset `DATABASE_URL`), rewrite the config as YAML or JSON, take a new backup, and restore that.
- A file record whose file is missing stops the restore, naming it.
- A failure after the schema build starts names the cause and empties the database again, keeping schemas and extension objects it did not create, so you can retry. If it cannot (another session holds a lock), recreate the database before retrying.
- Ctrl-C or `SIGTERM` stops the build, empties the database, and exits `130` (or `143`). A second signal during cleanup is ignored.

## Prove it live

The summary reads `Database: SQLite backup → PostgreSQL`; `sovrium start` with that `DATABASE_URL` shows the same records and stored credentials still work.
