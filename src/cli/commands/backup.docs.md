# Back Up and Restore

> Write everything an install needs into one archive with `sovrium backup`, and put it back on any machine with `sovrium restore`. The key that decrypts your stored credentials travels with the rows.

`sovrium backup` writes the install `sovrium start` would boot into one gzipped tar. `sovrium restore` checks everything, then puts it back.

## `sovrium backup`

```text
Usage: sovrium backup [config] [options]
```

```bash
sovrium backup                                   # app.yaml in the current directory
sovrium backup app.yaml --output /backups/atelier-2026-10-06.tar.gz
```

```console
$ sovrium backup app.yaml --output /backups/atelier-2026-10-06.tar.gz
Backup written to /backups/atelier-2026-10-06.tar.gz (5 files, 48 KB).
The .env file is not in the backup: keep its secrets in your own secret store.
```

Without `--output`, the archive is `sovrium-backup-<app>-<YYYYMMDD>-<HHMMSS>.tar.gz` in the current directory. The server can keep running: SQLite is copied online with `VACUUM INTO`.

A PostgreSQL dump is written to a private folder beside the archive and packed from there, so the backup uses the same memory whatever the size of the database. It needs free disk space beside the archive, about the size of the dump. The folder is removed when the backup ends.

### What the archive holds

| Entry                  | Holds                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| `manifest.json`        | Engine version, dialect, date, what was left out, and every other entry with its size and sha256            |
| `database/database.db` | SQLite: a consistent copy of the database                                                                   |
| `database/dump.sql`    | PostgreSQL: a plain-SQL dump made by `pg_dump`                                                              |
| `encryption-key`       | The data directory's key file, when the key lives there                                                     |
| `project/…`            | The config file and every `$ref` target it reaches, at their paths relative to the config's directory       |
| `storage/…`            | Uploaded files, when storage is local. S3 and database-stored files are counted in the manifest, not copied |

It is an ordinary `.tar.gz`, written readable by you only (`0600`). `.env` is never included; the manifest's `excluded` list records it.

**Treat the archive as a master credential.** With the `encryption-key` file, whoever holds it can decrypt every stored credential and, unless `AUTH_SECRET` is set separately, sign in as anyone. Encrypt it (with `age` or `gpg`) before it leaves the machine, and keep it off shared drives.

A key from `SOVRIUM_ENCRYPTION_KEY` is never written; the manifest names the variable instead. Restoring without it brings back the rows but not readable credentials. Files in an S3 bucket are counted, not copied: back the bucket up with your storage provider.

:::details When `backup` refuses

- **A `$ref` target outside the config's directory.** It could not be restored to the same place.
- **PostgreSQL without `pg_dump` on `PATH`.** Install the PostgreSQL client tools (`pg_dump` and `psql`):

  ```console
  $ sovrium backup app.yaml
  Error: The PostgreSQL client tool pg_dump is not on PATH, so the database cannot be dumped — nothing was written.

  Install the PostgreSQL client tools (pg_dump and psql), then run 'sovrium backup' again.
  ```

:::

## `sovrium restore`

```text
Usage: sovrium restore <file> [options]
```

Run it from the project directory. The config goes into the current directory; the database, key and uploads into `--data-dir`, else `SOVRIUM_DATA_DIR`, else `./.sovrium`.

```console
$ sovrium restore /backups/atelier-2026-10-06.tar.gz
Restored the backup taken on 2026-10-06 by Sovrium v0.29.1.

  Database: SQLite (/srv/atelier/.sovrium/database.db)
  Encryption key: /srv/atelier/.sovrium/encryption-key
  Config: 2 files (/srv/atelier)
  Storage: 1 file (/srv/atelier/.sovrium/storage)
  Checksums: 5 of 5 verified
```

The next `sovrium start` boots on it and decrypts the stored credentials. An archive from an older Sovrium is brought forward at that start. Every checksum is verified before the first write.

`--force` replaces the database, the key, the archived config files and the local storage directory.

:::details When `restore` refuses

Each refusal exits 1 with `— nothing was restored.`, in this order:

| Refused                                                                            | Way forward                                                   |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| The file is not a Sovrium backup                                                   | Pass an archive written by `sovrium backup`                   |
| The backup was taken by a newer Sovrium                                            | Restore it with that version or later (`sovrium update`)      |
| A server is running on the data directory                                          | Stop it with `sovrium stop`; `--force` does not override this |
| The data directory is not empty, or a config file the archive holds already exists | Pass `--force` to replace them                                |
| An entry does not match its sha256                                                 | Restore from another copy; the archive is damaged             |

:::

### The key after a restore

If the backup was taken with `SOVRIUM_ENCRYPTION_KEY`, set it to the same value before `sovrium start`; restore reminds you. If your environment sets a different key from the restored file, restore warns that credentials will not decrypt while it is set.

### A PostgreSQL backup into PostgreSQL

`DATABASE_URL` names the target, and `psql` must be on `PATH`. The dump replays in one transaction, so an error leaves the database as it was. An empty database (extensions only) needs no `--force`.

**`--force` replaces the app's data**: in the same transaction, it drops the `auth`, `drizzle` and `system` schemas and everything in `public`, keeping extension objects such as `vector` and other schemas. To roll back an upgrade: stop the server, reinstall the previous release, then run `sovrium restore <file> --force`.

:::details When a PostgreSQL restore refuses or stops

- **The database already holds tables**, without `--force`:

  ```console
  Error: DATABASE_URL names a PostgreSQL database that is not empty (it holds 6 tables, among them auth.user) — nothing was restored.
  ```

- **Reading which uploads to restore fails** after the replay. It says the database was restored but not the uploads folder: run it again with `--force`.

:::

### A SQLite backup into PostgreSQL

To move from SQLite to PostgreSQL, restore the SQLite backup with `DATABASE_URL` naming an **empty** PostgreSQL database. The summary reads `Database: SQLite backup → PostgreSQL`.

Restore migrates the SQLite copy, builds the PostgreSQL schema as `sovrium migrate` does, and copies every row in one transaction. Ids are kept, instants read as UTC, and numbering continues after the highest id. Encrypted credentials decrypt with the restored key; sessions survive only with the same `AUTH_SECRET`. A PostgreSQL backup into SQLite is refused.

Uploads go where the restored server will look:

- **No `STORAGE_PROVIDER`**: into the database, in the same transaction. The summary reads `Storage: 3 files (PostgreSQL database)`.
- **`STORAGE_PROVIDER=local`**: under `STORAGE_LOCAL_DIRECTORY`, after the copy commits.
- **`STORAGE_PROVIDER=s3`**: into the local folder, with a warning that nothing was uploaded to the bucket.

:::details What a SQLite-to-PostgreSQL restore refuses, stops on or rewrites

- **A non-empty database** (any table, view or sequence) is refused even with `--force`. Create a new, empty database, point `DATABASE_URL` at it, and run `sovrium restore` again:

  ```console
  Error: DATABASE_URL names a PostgreSQL database that is not empty (it holds 1 table, among them public.legacy_invoices) — nothing was restored.
  ```

- **A config written as code** (`.ts`, `.mts`, `.js`, `.mjs`) is refused before anything runs. Restore into SQLite first (unset `DATABASE_URL`), rewrite the config as YAML or JSON, take a new backup, and restore that:

  ```console
  Error: The backup's config project/app.ts is code, and a SQLite backup is restored into PostgreSQL only from a YAML or JSON config — nothing was restored.
  ```

- **A file record whose file is missing** stops the restore, naming it.
- **A failure after the schema build starts** names the cause and empties the database again, keeping schemas and extension objects it did not create, so you can retry. If it cannot (another session holds a lock), recreate the database before retrying.
- **Ctrl-C or `SIGTERM`** stops the build, empties the database, and exits 130 (or 143). A second signal during cleanup is ignored.
- **A UUID stored by an older engine as 32 hex characters** comes back in its 8-4-4-4-12 form: in its key, every link to the record, and wherever Sovrium names it (history, search, comments, approvals, access grants, notifications, form submissions, favorites). Your app's own tables are copied exactly as they were.
- **The schema build** runs in a child process that gets only the database URL, scratch directories and `PATH`, `HOME`, `TMPDIR`, `TZ`, `LANG`, `DATABASE_POOL_MAX` and `NODE_EXTRA_CA_CERTS`.

:::

### Only stored files come back

On every route, the restore brings back stored files only. Files left in the backup are counted without names:

- `Left in the backup: 1 file (owed a delete or still being uploaded)`: an upload in progress, or a file whose delete was still owed.
- `Left in the backup: 1 file (described by no file record)`: a file uploaded while the backup ran, or a deleted file whose delete could not be recorded.

A restore into a new or emptied folder makes a new store, so deletes the backup owed stay owed on the old one: see `sovrium storage owed`.
