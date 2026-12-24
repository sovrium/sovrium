# Restore Into PostgreSQL

> Replay a PostgreSQL backup into the database `DATABASE_URL` names, in one transaction, or replace an app's data there to roll back an upgrade.

Use when the person asks: "restore the backup into our Postgres", "roll back last night's upgrade", "the database is broken, put the backup back".

## Operation

```bash
DATABASE_URL=postgres://atelier@db.internal/atelier sovrium restore /backups/atelier-2026-10-06.tar.gz
sovrium restore /backups/atelier-2026-10-06.tar.gz --force   # replace the app's data
```

- `DATABASE_URL` names the target, and `psql` must be on `PATH`.
- The dump replays in one transaction, so an error leaves the database as it was.
- An empty database (extensions only) needs no `--force`.
- `--force` replaces the app's data: in the same transaction, it drops the `auth`, `drizzle` and `system` schemas and everything in `public`, keeping extension objects such as `vector` and other schemas.
- To roll back an upgrade: stop the server, reinstall the previous release, then run `sovrium restore <file> --force`.
- Every rule of **Restore a Backup** ([restore](/en/docs/restore)) applies too.

## Constraints

- The database already holds tables, without `--force`: `Error: DATABASE_URL names a PostgreSQL database that is not empty (it holds 6 tables, among them auth.user) — nothing was restored.`
- Reading which uploads to restore fails after the replay: it says the database was restored but not the uploads folder. Run it again with `--force`.
- A PostgreSQL backup into SQLite is refused.

## Prove it live

The summary names the PostgreSQL database; `sovrium start` with the same `DATABASE_URL` boots on the restored data.
