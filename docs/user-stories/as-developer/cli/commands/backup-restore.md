# `sovrium backup` and `sovrium restore` — One Archive for a Whole Install

> **Feature Area**: CLI - Operations
> **Commands**:
>
> - `sovrium backup [config] [--output <file>]`
> - `sovrium restore <file> [--data-dir <dir>] [--force]`
>
> **Source**: `src/cli/commands/backup.ts`, `src/cli/commands/restore.ts`
> **E2E Specs**: `specs/cli/commands/backup-restore.spec.ts`
> **Decision**: DEC-272, DEC-951, DEC-952, DEC-953, DEC-954, DEC-955

---

## US-CLI-COMMANDS-BACKUP-RESTORE: Back up and restore a whole install with one command

**As a** platform operator running Sovrium on my own server,
**I want to** run `sovrium backup` to get one archive holding everything my install needs, and `sovrium restore` to put it back on any machine,
**so that** a disk failure, a bad upgrade or a move to new hardware costs me two commands instead of a page of `sqlite3` and `cp` incantations — and the restored app can still read the credentials it stored, because the key that encrypts them travelled with the rows.

### Behavior

#### What the archive holds

`sovrium backup` writes ONE gzipped tar (`.tar.gz`). Without `--output` it lands in the current directory as `sovrium-backup-<app>-<YYYYMMDD>-<HHMMSS>.tar.gz`.

| Entry                  | Holds                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest.json`        | Engine version, dialect, timestamp, what was included and excluded, and every other entry with its size and sha256                              |
| `database/database.db` | SQLite: a consistent copy taken online with SQLite's own backup (`VACUUM INTO`), safe under WAL while the server keeps serving                  |
| `database/dump.sql`    | PostgreSQL: a logical dump made by `pg_dump`. Without `pg_dump` on `PATH` the command refuses and names the PostgreSQL client tools             |
| `encryption-key`       | The data directory's key file, when the key lives there. When `SOVRIUM_ENCRYPTION_KEY` supplies it, the manifest says so and no key is archived |
| `project/…`            | The config tree `sovrium validate` resolves: the config file and every `$ref` target, at their paths relative to the config's directory         |
| `storage/…`            | Uploaded files, when storage is local. S3 and PostgreSQL-stored files are listed in the manifest (provider, bucket, file count), not copied     |

The `.env` file is **never** included: secrets belong in the operator's own secret store, and the manifest's `excluded` list and a stderr line both say so.

A restore holds to the same rule on its side (DEC-2061): an archive somebody edited may hold an environment file, `.env` or any name that starts with `.env.` other than an example. It is never written, the report names it as left out, and the `.env` already in the folder is neither replaced nor counted as a file in the way. A `.sovrium` folder among the archive's project files is left out and named the same way (DEC-2061 Amendment 1): the database, the key and the uploads come back from their own entries.

Which files of the project come back, and that the restore runs none of them, is [its own story](./restore-project.md) (`US-CLI-COMMANDS-RESTORE-PROJECT`).

The backup leaves the project's environment files out wherever it meets them, the uploads folder included when that folder is the project folder or holds it.

#### Restoring

`sovrium restore <file>` is the inverse. It writes the config tree into the current directory and the data into `--data-dir` (default: `SOVRIUM_DATA_DIR`, else `./.sovrium`). It checks, in this order, and stops at the first refusal with nothing written:

1. The file is a Sovrium backup (it has a readable `manifest.json` in the documented format).
2. The archive's engine version is not newer than the running binary — an older archive is fine, because the next `sovrium start` brings the schema forward.
3. No server is running on the target — the same lock file `sovrium stop` reads. `--force` does not override this one.
4. The uploads have a folder of their own: `STORAGE_LOCAL_DIRECTORY` names neither the project directory nor a folder that holds it, whatever the spelling or the links of the path. `--force` does not override this one, because it would empty that folder. With `--force`, the uploads folder may not be the data directory, nor hold it, either. An archive with no upload to write there passes.
5. The data directory is empty and no archived config file already exists in the project directory — unless `--force` is passed.
6. Every entry matches its sha256 in the manifest, verified before the first byte is written.

On success it prints what it restored (database, key, config files, stored files, checksums verified). The next `sovrium start` boots on it and decrypts the credentials stored before the backup.

#### What every restore leaves in the backup

Whatever database it restores into, a restore that writes the uploads to a folder writes only stored files (DEC-1432). An upload that was still in progress when the backup was taken, a file the install still owed a delete, and a file nothing in the backup describes are left in the backup and never written to the new folder; the summary counts them on the two `Left in the backup:` lines and names none of them. The database comes back as the backup holds it, so each pending delete keeps the store it was owed on: restored into another directory, it stays owed on the old one, which still holds those bytes. A restored file is owed, once deleted, on the store the restore wrote it to (DEC-1433).

Since DEC-1435 decision 7, the store the restore writes into is known by the mark its folder keeps in a hidden `.sovrium-store` file. The restore reads that mark, or creates one, before it writes the first file, and never writes the backup's own mark from the archive. A restore into a new or emptied folder therefore makes a new store, and the backup's pending deletes stay owed on the backed-up store, listed by `sovrium storage owed` as another store's; a restore into the folder the backup was taken from writes into that same store.

#### Restoring a PostgreSQL backup into PostgreSQL

A backup taken on PostgreSQL holds a `pg_dump` script. `sovrium restore` replays it with `psql` into the database `DATABASE_URL` names, in one transaction, so a failed replay leaves the database exactly as it was.

- **An empty database restores without `--force`.** A database where only extensions are installed counts as empty.
- **A database that already holds data is refused unless `--force` is passed.** The refusal happens before `psql` runs, names how many tables the database holds and the first of them, and offers the two ways forward: `--force`, or an empty database.
- **`--force` replaces the app's data.** Inside the same transaction as the replay, it first drops the app's own objects: the `auth`, `drizzle` and `system` schemas whole, and every table, view, sequence, type and function in `public`. Objects an installed extension owns are kept, and so is every other schema. Then the dump is replayed. This is how an operator rolls an app's data back to a backup, for instance after a failed upgrade.
- **A failed replay changes nothing.** The drop and the replay are one transaction: when `psql` stops on an error, the database is left as it was, the message names `psql`'s error and says so, and it never recommends a flag that was already given.

#### Restoring a SQLite backup into PostgreSQL

A backup taken on SQLite restores into PostgreSQL when `DATABASE_URL` names an **empty** PostgreSQL database. This is how an install moves from the zero-config SQLite default to PostgreSQL without losing its rows, its accounts or the credentials it stored.

- **The schema is built, not copied.** The PostgreSQL schema comes from the engine's own migrations and the restored config's tables, exactly as `sovrium migrate` builds it. The SQLite copy is first brought forward to the running engine's schema, so a backup taken by an older engine restores the same way a same-engine one does.
- **Rows keep their ids.** Every record, account, session, connection, automation run, activity entry, link and file record arrives with the id it had. Values are converted to their PostgreSQL types (true/false, dates and instants, JSON, lists, durations, decimals). A value that cannot be converted stops the restore and names the table, the column and the row.
- **Numbering continues.** Record ids and autonumber fields continue after the highest number the install ever issued, so a number that once belonged to a deleted record is never issued again.
- **The search index is rebuilt** on PostgreSQL, so the command palette finds the restored records.
- **Stored credentials still decrypt.** Their ciphertext is copied as it is, never decrypted. The key travels as it does in any restore: the backup's key file, or the `SOVRIUM_ENCRYPTION_KEY` the backup was taken with.
- **Uploads go where the server will look for them.** With no `STORAGE_PROVIDER` set, a PostgreSQL server keeps files in the database, so the uploads are loaded into it with the rows, inside the same all-or-nothing copy, and the summary reads `Storage: <n> files (PostgreSQL database)`. With `STORAGE_PROVIDER=local` they are written to the storage folder as in any restore. A bucket on S3 is not uploaded to: the files land in the local folder and a warning says so.
- **Only stored files come back.** An upload that was still in progress when the backup was taken is not a file: its record is not copied, and its bytes, if the backup holds them, are neither loaded nor written. A file the install still owed a delete (its record was deleted, an account erasure among the causes) is left in the backup too, and its pending delete is copied unchanged, still owed on the store it was owed on: the old install, and the backup itself, still hold those bytes. Nothing is owed on the new install for either, since it never received them. The summary's `Storage:` line counts the files restored, and one more line says how many were left in the backup, never which. This holds whether the uploads are loaded into the database or written to a folder.
- **A file nothing describes is left in the backup.** An uploaded file that no file record, no upload in progress and no pending delete of the backup describes is not restored either, whether the uploads are loaded into the database or written to a folder, and nothing is owed for it on the new install. It is not a file the restored server could serve: it is a file uploaded while a live backup was being taken, after its database was read, or the bytes of a deleted file whose pending delete could not be recorded, an erased person's among them. The restore goes on, and a line of its own, `Left in the backup: <n> file(s) (described by no file record)`, counts such files without naming them.
- **A file record must have its file.** A file record whose file is missing from the backup stops the restore and names it, with the database left empty: that is a file the restored server would serve as missing.
- **Nothing is resurrected.** A deleted record stays deleted, an account scheduled for erasure stays scheduled for the same instant and is erased by the restored server when its grace period ends, and the sessions an erasure request revoked stay revoked. An account already erased is not in the backup.
- **The database file is not written** into the data directory: the rows live in PostgreSQL.
- **All or nothing.** If anything fails while the rows are copied, the PostgreSQL database is left empty again and no file is written, and the message names the table the copy stopped at.
- **Only into an empty database.** A database holding any table or view is refused before anything is written, and `--force` does not change that. A database where only extensions are installed counts as empty. `--force` keeps its meaning for the config files and the data directory.
- **Only what it created is removed.** When a restore into PostgreSQL fails or is interrupted (Ctrl-C), it removes the schemas and tables it created and its temporary copy of the data. A schema the database already had, with whatever it holds, is left alone.
- **No code from the backup runs.** A backup whose config is a TypeScript or JavaScript file is not restored into PostgreSQL. Restore it into SQLite first, which runs nothing, and write the config as YAML or JSON.
- **A failure after the copy still leaves an empty database.** If a file cannot be written after the rows reached PostgreSQL, the database is emptied again, so running `sovrium restore` again with `--force` works.
- **One direction.** A PostgreSQL backup still restores only into PostgreSQL.

The summary names the move: `Database: SQLite backup → PostgreSQL`.

### Example Invocations

```bash
# Back up a running app (no downtime)
$ sovrium backup app.yaml --output /backups/atelier-2026-10-06.tar.gz
Backup written to /backups/atelier-2026-10-06.tar.gz (6 files, 1.4 MB).

# Restore it on a new machine, from the project directory
$ sovrium restore /backups/atelier-2026-10-06.tar.gz
Restored the backup taken on 2026-10-06 by Sovrium v0.29.1.

  Database: SQLite (/srv/atelier/.sovrium/database.db)
  Encryption key: /srv/atelier/.sovrium/encryption-key
  Config: 2 files (/srv/atelier)
  Storage: 3 files (/srv/atelier/.sovrium/storage)
  Checksums: 6 of 6 verified
```

### Shared folders

An app may list folders outside its own under `sharedFolders` ([shared config folders](../shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`). `backup` carries the listed folders' config files the app reads under `shared/<folder name>/` instead of refusing them (`CLI-BACKUP-RESTORE-045`), and `restore` never writes into a listed folder: it names each shared file it leaves as it is (`CLI-BACKUP-RESTORE-046`). A `$ref` outside the app and every listed folder is still refused. An older engine's restore refuses an archive carrying `shared/` entries.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                         | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-BACKUP-RESTORE-001          | `sovrium backup` writes one archive holding the database, the key, the config tree and the uploads, each listed in `manifest.json` with its size and sha256; `.env` excluded                                                                                                      | ✅     |
| CLI-BACKUP-RESTORE-002          | When the key comes from `SOVRIUM_ENCRYPTION_KEY`, the archive records that and carries no key                                                                                                                                                                                     | ✅     |
| CLI-BACKUP-RESTORE-003          | On PostgreSQL without `pg_dump` on `PATH`, `sovrium backup` refuses, names the tool and writes nothing                                                                                                                                                                            | ✅     |
| CLI-BACKUP-RESTORE-004          | `sovrium restore` into empty directories brings back a server that boots, serves the rows and files, and decrypts the stored credential                                                                                                                                           | ✅     |
| CLI-BACKUP-RESTORE-005          | `sovrium restore` refuses an archive taken by a newer engine and restores nothing                                                                                                                                                                                                 | ✅     |
| CLI-BACKUP-RESTORE-006          | `sovrium restore` refuses a non-empty data directory or an existing config file unless `--force` is passed                                                                                                                                                                        | ✅     |
| CLI-BACKUP-RESTORE-007          | `sovrium restore` refuses while a server is running on the data directory, even with `--force`                                                                                                                                                                                    | ✅     |
| CLI-BACKUP-RESTORE-008          | `sovrium restore` refuses a damaged or foreign archive before writing anything                                                                                                                                                                                                    | ✅     |
| CLI-BACKUP-RESTORE-009          | `sovrium backup` writes the archive readable and writable by its owner only (mode `0600`), not with what the umask leaves                                                                                                                                                         | ✅     |
| CLI-BACKUP-RESTORE-010          | A restored SQLite install starts on the next version of its config: the migration completes, the search index is rebuilt, and the palette finds restored and new records                                                                                                          | ✅     |
| CLI-BACKUP-RESTORE-011          | `sovrium restore` of a SQLite backup into an empty PostgreSQL database brings back a server that boots on PostgreSQL, serves the same records under the same ids, serves the uploaded files, signs the operator in and decrypts the stored credential                             | ✅     |
| CLI-BACKUP-RESTORE-012          | Restoring a SQLite backup into PostgreSQL copies the accounts, sessions, connections, automation runs, activity entries and file records with their ids                                                                                                                           | ✅     |
| CLI-BACKUP-RESTORE-013          | Restoring a SQLite backup into PostgreSQL keeps every field's value: checkboxes, dates, date-times, decimals, multiple choices, JSON, durations and long text                                                                                                                     | ✅     |
| CLI-BACKUP-RESTORE-014          | After restoring a SQLite backup into PostgreSQL, new records and autonumbers continue after the highest number ever issued, and a deleted record stays deleted                                                                                                                    | ✅     |
| CLI-BACKUP-RESTORE-015          | After restoring a SQLite backup into PostgreSQL, the command palette finds the restored records                                                                                                                                                                                   | ✅     |
| CLI-BACKUP-RESTORE-016          | `sovrium restore` refuses to put a SQLite backup into a PostgreSQL database that is not empty, even with `--force`, and writes nothing                                                                                                                                            | ✅     |
| CLI-BACKUP-RESTORE-017          | When the copy into PostgreSQL fails part-way, the database is left empty, no file is written, and the message names the table                                                                                                                                                     | ✅     |
| CLI-BACKUP-RESTORE-018          | A SQLite backup taken by an older engine is brought forward before its rows are copied into PostgreSQL                                                                                                                                                                            | ✅     |
| CLI-BACKUP-RESTORE-019          | When a restore into PostgreSQL fails, emptying the database again removes only what the restore created and keeps a schema the database already had                                                                                                                               | ✅     |
| CLI-BACKUP-RESTORE-020          | `sovrium restore` refuses to put a SQLite backup whose config is code into PostgreSQL, runs none of it, and writes nothing                                                                                                                                                        | ✅     |
| CLI-BACKUP-RESTORE-021          | An interrupted restore into PostgreSQL empties the database again, removes its temporary copy of the data and says nothing was restored                                                                                                                                           | ✅     |
| CLI-BACKUP-RESTORE-022          | When writing a file fails after the rows reached PostgreSQL, the database is emptied again so the advised retry with `--force` succeeds                                                                                                                                           | ✅     |
| CLI-BACKUP-RESTORE-023          | Restoring a SQLite backup into PostgreSQL with `STORAGE_PROVIDER=local` writes the uploads into that folder, where the restored server serves them                                                                                                                                | ✅     |
| CLI-BACKUP-RESTORE-024          | Restoring a SQLite backup into PostgreSQL with `STORAGE_PROVIDER=s3` writes the uploads to the local folder and warns that the bucket was not uploaded to                                                                                                                         | ✅     |
| CLI-BACKUP-RESTORE-025          | When a SQLite backup restored into PostgreSQL holds an uploaded file nothing in the backup describes, the restore succeeds without loading it, counts it on its own line and names it nowhere in its output                                                                       | ✅     |
| CLI-BACKUP-RESTORE-026          | When a SQLite backup restored into PostgreSQL holds a file record whose file is missing from the backup, the restore stops naming it, and the database is left empty                                                                                                              | ✅     |
| CLI-BACKUP-RESTORE-027          | An account scheduled for erasure arrives in PostgreSQL still scheduled for the same instant, with no session back, and the restored server erases it when its grace period ends                                                                                                   | ✅     |
| CLI-BACKUP-RESTORE-028          | When a restore into PostgreSQL fails after the schema was built, emptying the database again also removes the functions the restore created and keeps a function the database already had                                                                                         | ✅     |
| CLI-BACKUP-RESTORE-029          | `sovrium restore` of a PostgreSQL backup refuses a PostgreSQL database that already holds data unless `--force` is passed, before `psql` runs, and writes nothing                                                                                                                 | ✅     |
| CLI-BACKUP-RESTORE-030          | `sovrium restore --force` of a PostgreSQL backup replaces the app's schemas and tables in a populated PostgreSQL database, in one transaction, and keeps what is not the app's                                                                                                    | ✅     |
| CLI-BACKUP-RESTORE-031          | When the replay of a PostgreSQL dump fails under `--force`, the database is left exactly as it was and the message does not recommend `--force` again                                                                                                                             | ✅     |
| CLI-BACKUP-RESTORE-032          | `sovrium restore --help` says what `--force` replaces on PostgreSQL                                                                                                                                                                                                               | ✅     |
| CLI-BACKUP-RESTORE-033          | Restoring a SQLite backup into PostgreSQL creates no file record for an upload that was still in progress, whether or not its bytes are in the backup, and serves no such file                                                                                                    | ✅     |
| CLI-BACKUP-RESTORE-034          | A SQLite backup holding a file still owed a delete restores into PostgreSQL without that file, keeps the pending delete owed on its original store, and names the file nowhere in its output                                                                                      | ✅     |
| CLI-BACKUP-RESTORE-035          | Restoring a SQLite backup into PostgreSQL with `STORAGE_PROVIDER=local` writes neither a file still owed a delete nor an upload that was in progress into the storage folder                                                                                                      | ✅     |
| CLI-BACKUP-RESTORE-036          | Restoring a SQLite backup into PostgreSQL with `STORAGE_PROVIDER=local` does not write an uploaded file that nothing in the backup describes into the storage folder                                                                                                              | ✅     |
| CLI-BACKUP-RESTORE-037          | Restoring a SQLite backup into SQLite in another data directory writes neither a file still owed a delete nor an upload that was in progress into the new storage folder, keeps the pending delete owed on its original store, and a restored file is deleted from the new folder | ✅     |
| CLI-BACKUP-RESTORE-038          | Restoring a SQLite backup into SQLite does not write an uploaded file that nothing in the backup describes into the storage folder, counts it on its own line and names it nowhere                                                                                                | ✅     |
| CLI-BACKUP-RESTORE-039          | Restoring a SQLite backup into PostgreSQL keeps the records whose UUID ids SQLite wrote as 32 hex characters, each under the same id in the 8-4-4-4-12 form, and every link to them                                                                                               | ✅     |
| CLI-BACKUP-RESTORE-040          | After restoring a SQLite backup into PostgreSQL, a record whose UUID id SQLite wrote as 32 hex characters keeps its history and is found by the command palette, and no activity entry names it in the old spelling                                                               | ✅     |
| CLI-BACKUP-RESTORE-041          | After restoring a SQLite backup into PostgreSQL, a record whose UUID id SQLite wrote as 32 hex characters keeps the waiting review that freezes it, its comments and the readers its grants admit                                                                                 | ✅     |
| CLI-BACKUP-RESTORE-042          | After restoring a SQLite backup into PostgreSQL, a notification, a form submission and a favorite still lead to such a record, and no engine column names it in the old spelling                                                                                                  | ✅     |
| CLI-BACKUP-RESTORE-043          | Restoring a SQLite backup into PostgreSQL leaves an app table's own values as they were, even in text fields named `table_name` and `record_id`                                                                                                                                   | ✅     |
| CLI-BACKUP-RESTORE-044          | After restoring a SQLite backup into PostgreSQL, a comment posted through the table's id, and a thread marked read through it, stay on such a record, whichever spelling of the table reads them                                                                                  | ✅     |
| CLI-BACKUP-RESTORE-045          | A backup of an app that lists a shared folder carries the shared config files it reads under `shared/<folder name>/`, each with its sha256 in the manifest                                                                                                                        | ✅     |
| CLI-BACKUP-RESTORE-046          | A restore never writes into a listed folder: a shared file changed since the backup keeps its current content, and the summary names it as left as it is                                                                                                                          | ✅     |
| CLI-BACKUP-RESTORE-047          | `sovrium restore` never writes an environment file an archive holds and names it as left out; the `.env` of the folder is kept as it is, `--force` included, and does not stop the restore; `.env.example` and a stored upload of that name come back                             | ✅     |
| CLI-BACKUP-RESTORE-050          | `sovrium restore` refuses to write uploads into the project folder, or into a folder that holds it, `--force` included; it names `STORAGE_LOCAL_DIRECTORY` and changes no file, and the restore succeeds once the uploads have a folder of their own                              | ✅     |
| CLI-BACKUP-RESTORE-051          | `sovrium backup` leaves the `.env` of the project out of the archive when the uploads folder is the project folder too, and still carries the uploads                                                                                                                             | ✅     |
| CLI-BACKUP-RESTORE-REGRESSION   | An operator backs up a running install, restores it elsewhere, and every refusal holds                                                                                                                                                                                            | ✅     |
| CLI-BACKUP-RESTORE-REGRESSION-2 | The archive an operator writes is private to its owner                                                                                                                                                                                                                            | ✅     |

**The archive is private to its owner (CLI-BACKUP-RESTORE-009, DEC-284).** The archive is a master credential: every row, and — when the key lives in the data directory — the key that decrypts the stored credentials. It is written `0600`, as the key file itself is, and the partial file it is assembled in is created `0600` before a byte is written into it, so there is no moment at which it is readable by others.

**A restored database must still migrate (CLI-BACKUP-RESTORE-010).** On SQLite the command palette's search index is a full-text table that SQLite backs with shadow tables of its own, which it refuses to drop directly. The archive's copy is taken with `VACUUM INTO`, which writes those shadow tables ahead of the full-text table they belong to. A boot that only checks the schema is unaffected, but the first boot that migrates it — the next config version, say — clears the index in that copied order and stops on `table … may not be dropped`. Restoring and then deploying a config change is an ordinary recovery path, so the restored install must take it, with its search index rebuilt afterwards.

**A forced restore replaces a PostgreSQL database in one transaction (CLI-BACKUP-RESTORE-029..032, DEC-1016).** The replace and the replay travel together, so an operator can roll an app back to its pre-upgrade backup without writing SQL by hand, and either all of it happens or nothing changes.

**Only stored files come back (CLI-BACKUP-RESTORE-033..035, DEC-1322).** An upload in progress when the backup was taken and bytes the install still owed a delete are left in the backup, and a pending delete keeps the store it was owed on.

**A file nothing describes is left behind, not refused (CLI-BACKUP-RESTORE-025, 036, DEC-1322 amendment).** An uploaded file with no record, no upload in progress and no pending delete arises in two ways: it was uploaded while a live backup was being taken, after its database was read, or it is what remains of a deleted file. It is left in the backup on every route, counted on a line of its own, and never named. A file record whose file is missing stops the restore (CLI-BACKUP-RESTORE-026).

**A UUID SQLite wrote without hyphens is restored with them (CLI-BACKUP-RESTORE-039, 040, DEC-1635).** An earlier engine gave a record of a table keyed by UUID (or by text) an id of 32 hex characters on SQLite, where PostgreSQL writes the 8-4-4-4-12 form. The copy into PostgreSQL writes the same UUID in the 8-4-4-4-12 form, in the key, in every link to the record, and in the activity and search entries that name it, so the record answers on its new spelling, its links resolve and its history follows. A new record on SQLite gets the hyphenated form from the start (APP-TABLES-PRIMARYKEY-016). Every other place the engine names such a record follows it too (CLI-BACKUP-RESTORE-041, 042): a waiting review keeps freezing it, its comments stay on it, a grant keeps admitting its reader, and a notification, a form submission or a favorite still leads to it. A comment and a read mark stored under the table's id, because they were posted through `/api/tables/<id>/...`, follow it the same way as those stored under its name (CLI-BACKUP-RESTORE-044). An app table's own values are never rewritten, whatever its fields are called (CLI-BACKUP-RESTORE-043). A table created by an earlier engine on SQLite keeps writing the old spelling until a config change rebuilds it; one table holding both spellings works and restores (DEC-1635 amendments).

### Implementation References

- Command handlers: `src/cli/commands/backup.ts`, `src/cli/commands/restore.ts`, wired as exit commands in `src/cli/index.ts`
- Archive I/O: `Bun.Archive` (as in `src/cli/commands/update.ts` and `init/remote-template.ts`)
- Data directory, key and uploads paths: `src/domain/models/process-env/data-dir.ts`
- Server lock: `src/infrastructure/server/lock-file.ts` (`readLockFile`, the one `sovrium stop` reads)
- Engine version: `getCurrentVersion` in `src/cli/commands/update.ts`
- Terminal voice: `docs/architecture/patterns/terminal-language.md` (T21 errors, T22 success, T25 labels)
