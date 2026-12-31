# Upgrade from 0.51: backup and restore

> What `sovrium backup` and `sovrium restore` refuse, use and leave out in Sovrium 0.52.0, to settle before you need a restore, and when to look at an earlier one.

Use when the person asks: "my restore is refused since 0.52", "which psql does a restore need?", "did an old restore go to the right server?", "why is my .env not restored?".

## Operation

No operation ships for this yet: try your last backup on a machine you can throw away, with 0.52.0.

```bash
psql --version   # 17.6 or later, 16.10 or later in version 16, 15.14 or later in version 15
sovrium restore /backups/pre-upgrade.tar.gz --data-dir ./restore-test
```

## Look at an earlier restore into PostgreSQL

- Before 0.52.0, `sovrium restore` checked the server named in `DATABASE_URL`, then could write to another one, when `PGHOSTADDR` was set or when `PGSERVICE` named a service holding `hostaddr`. It then said that the restore was done. With `--force`, it could remove tables of that other server. If you ran a restore with one of these set, look at that other server: it may hold the restored tables, and may miss its own. This version no longer follows them.
- A backup made with one of these set may hold the other server's data. Make a new one.
- An earlier restore that was stopped part-way may have kept a part of the backup. Restore the archive again, with `--force`.

## Upgrading from 0.51: the server and its tools

- Both commands work on the server and database Sovrium itself opens. `PGSERVICE` and `PGHOSTADDR` no longer choose the server: put it in `DATABASE_URL`. `PGDATABASE`, when set, names the database, as for `sovrium start`.
- `psql` and `pg_dump` check the server's certificate as strictly as Sovrium does. With `sslmode=verify-full`, or `sslmode=require` and `sslrootcert`, they need a root certificate they can read.
- A `DATABASE_URL` that holds `sslpassword`, or names a socket file other than `.s.PGSQL.<port>`, is refused. Use a key file with no passphrase; name the server by host and port.
- With an older `psql` than above, 14 and 13 included, a restore changes nothing and names those versions. Update the PostgreSQL client tools.
- A dump that holds a command for `psql` itself is refused. Make the backup again with `sovrium backup`.
- A restore stopped part-way leaves the database as it was. Your own `psql` settings file is not read.
- Before it replays a PostgreSQL backup, `sovrium restore` names the database and the role that run it, on the error output. The report and the exit code do not change.
- Restore a PostgreSQL backup you did not make into a database of its own, with a role that is not a superuser.

## Upgrading from 0.51: where the uploads are

A restore is refused, with `--force` or without:

- when `STORAGE_LOCAL_DIRECTORY` is the project folder or one that holds it, or is, holds or links to the data directory. Move the uploads to a folder of their own and name it.
- when the backup is kept in the uploads folder. Move it out first.
- when the backup's manifest and content disagree on the database. Restore from another copy.

## Upgrading from 0.51: what is left out

- Environment files (`.env`, `.env.*`), version control folders (`.git`, `.hg`) and the files a server keeps are not restored; each is named. Write your own `.env`. One already in the folder is kept.
- A config that is a TypeScript file is restored without being loaded: the shared files it uses are named as not checked.

## Prove it live

The restore ends with `Checksums: <n> of <n> verified`, and `sovrium start` on it shows the records of that day.
