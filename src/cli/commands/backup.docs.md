# Back Up and Restore

> Write everything an install needs into one archive with `sovrium backup`, and put it back on any machine with `sovrium restore`. The key that decrypts your stored credentials travels with the rows.

Use when the person asks: "back up my app", "save everything before I upgrade", "make a copy of the database every night", "I want to move the app to another server".

## Operation

`sovrium backup` writes the install `sovrium start` would boot into one gzipped tar. The server can keep running: SQLite is copied online with `VACUUM INTO`.

```console
$ sovrium backup app.yaml --output /backups/atelier-2026-10-06.tar.gz
Backup written to /backups/atelier-2026-10-06.tar.gz (5 files, 48 KB).
The .env file is not in the backup: keep its secrets in your own secret store.
```

- `Usage: sovrium backup [config] [options]`; with no config, `app.yaml` in the current directory.
- Without `--output`, the archive is `sovrium-backup-<app>-<YYYYMMDD>-<HHMMSS>.tar.gz` in the current directory.
- A PostgreSQL dump is written to a private folder beside the archive and packed from there, so the backup uses the same memory whatever the size of the database. It needs free disk space beside the archive, about the size of the dump. The folder is removed when the backup ends.
- Putting it back: **Restore a Backup** ([restore](/en/docs/restore)).

## What the archive holds

- `manifest.json`: engine version, dialect, date, what was left out, and every other entry with its size and sha256.
- `database/database.db` (SQLite): a consistent copy of the database. `database/dump.sql` (PostgreSQL): a plain-SQL dump made by `pg_dump`.
- `encryption-key`: the data directory's key file, when the key lives there. A key from `SOVRIUM_ENCRYPTION_KEY` is never written; the manifest names the variable instead.
- `project/…`: the config file and every `$ref` target it reaches, at their paths relative to the config's directory.
- `shared/<folder>/…`: files the config reads from a folder listed under `sharedFolders`. Restore never writes them; it warns, naming each one missing or changed since the backup.
- `storage/…`: uploaded files, when storage is local. S3 and database-stored files are counted in the manifest, not copied: back the bucket up with your storage provider.
- It is an ordinary `.tar.gz`, written readable by you only (`0600`). `.env` is never included, even when the uploads folder is the project folder; the manifest's `excluded` list records it.

## Constraints

- Treat the archive as a master credential. With the `encryption-key` file, whoever holds it can decrypt every stored credential and, unless `AUTH_SECRET` is set separately, sign in as anyone. Encrypt it (with `age` or `gpg`) before it leaves the machine, and keep it off shared drives.
- Restoring without the `SOVRIUM_ENCRYPTION_KEY` the backup was taken with brings back the rows but not readable credentials.
- Refused: a `$ref` target outside the config's directory and the folders it lists under `sharedFolders`; it could not be restored to the same place. List its folder, or move the file into the app.
- Refused: PostgreSQL without `pg_dump` on `PATH`, with `Error: The PostgreSQL client tool pg_dump is not on PATH, so the database cannot be dumped — nothing was written.` Install the PostgreSQL client tools (`pg_dump` and `psql`), then run `sovrium backup` again. The official Docker image has neither: see **Deploy Sovrium with Docker Compose and PostgreSQL**.
- `pg_dump` works on the server and database Sovrium itself opens; `PGSERVICE` and `PGHOSTADDR` are not used. A `database` parameter of the address counts.
- A `pg_dump` in the project folder is never started. The folder the command runs in counts as the project when it holds the config, except your home folder. So does `node_modules` in every folder above.
- Refused: a `DATABASE_URL` that holds `sslpassword` (use a key file with no passphrase), or that names a socket file other than `.s.PGSQL.<port>` (name the server by host and port, or by the folder of a socket with that name).
- Use the client tools of your server's own version. An older `pg_dump` refuses a newer server, and a dump made by a newer one may not load into an older server.
- One line names the `psql` a restore needs when this machine's is too old. The backup is written all the same.

## Prove it live

The command prints `Backup written to <file> (<n> files, <size>).`, and `tar -tzf <file>` lists `manifest.json` and the database entry.
