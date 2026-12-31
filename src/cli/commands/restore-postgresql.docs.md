# Restore Into PostgreSQL

> Replay a PostgreSQL backup into the database `DATABASE_URL` names, in one transaction, or replace an app's data there to roll back an upgrade.

Use when the person asks: "restore the backup into our Postgres", "roll back last night's upgrade", "the database is broken, put the backup back".

## Operation

Check the version of the server first, because the restore does not: Sovrium starts only on PostgreSQL 15 or later.

```bash
export DATABASE_URL=postgres://atelier@db.internal/atelier
psql "$DATABASE_URL" -c 'SHOW server_version'   # below 15: do not restore into this server
sovrium restore /backups/atelier-2026-10-06.tar.gz
sovrium restore /backups/atelier-2026-10-06.tar.gz --force   # replace the app's data
```

- On an older server, a backup made by Sovrium 0.51 or earlier is restored whole, `--force` replacing the data that was there, and then `sovrium start` refuses the server. One made by a later version stops on an SQL syntax error that names no PostgreSQL version.
- `psql` works on the server and database Sovrium itself opens: `DATABASE_URL`, completed by `PGDATABASE` when set. A `database` parameter of the address counts above it. `PGSERVICE` and `PGHOSTADDR` are not used, and a line says so. `PGPASSFILE` and the certificate settings are.
- A `psql` in the project folder, or found by a relative entry of `PATH`, is never started. The folder the command runs in counts as the project when it holds it, except your home folder. So does `node_modules` in every folder above.
- `psql` must be on `PATH`: 17.6 or later, 16.10 or later in version 16, 15.14 or later in version 15. The official Docker image has none: see **Deploy Sovrium with Docker Compose and PostgreSQL**.
- The dump replays in one transaction, so an error or a stop part-way leaves the database as it was. Only SQL is replayed, and your own `psql` settings file is not read.
- Before the replay, one line on the error output names the database and the role: `This backup is SQL: the database "atelier" runs it with the rights of the role "atelier". Restore only a backup you made or trust.`
- An empty database (extensions only) needs no `--force`.
- `--force` replaces the app's data: in the same transaction, it drops the `auth`, `drizzle` and `system` schemas and everything in `public`, keeping extension objects such as `vector` and other schemas.
- To roll back an upgrade: stop the server, reinstall the previous release, then run `sovrium restore <file> --force`.
- Every rule of **Restore a Backup** ([restore](/en/docs/restore)) applies too.

## Constraints

- The database already holds tables, without `--force`: `Error: DATABASE_URL names a PostgreSQL database that is not empty (it holds 6 tables, among them auth.user) — nothing was restored.`
- The restore already ran on a server older than 15, and the start is refused: the backup is intact, in the database and in the archive. Restore the same archive into a server 15 or later, or reinstall the Sovrium version that made the backup, which runs on that database.
- Reading which uploads to restore fails after the replay: it says the database was restored but not the key, the uploads or the project. Run it again with `--force`.
- The dump holds a command for the `psql` program itself: refused with nothing restored. Make the backup again with `sovrium backup`.
- `psql` is older than those versions, 14 and 13 included, or does not say what it can do: refused before anything changes, `--force` included. Update the PostgreSQL client tools to the latest release of your server's version.
- A PostgreSQL backup into SQLite is refused.
- `DATABASE_URL` holds `sslpassword`: refused, `--force` included, from a SQLite backup too. Use a key file with no passphrase, readable by you alone.
- `DATABASE_URL` names a socket file other than `.s.PGSQL.<port>`: refused the same way. Name the server by host and port, or by the folder of a socket with that name.

## Prove it live

The summary names the PostgreSQL database; `sovrium start` with the same `DATABASE_URL` boots on the restored data.
