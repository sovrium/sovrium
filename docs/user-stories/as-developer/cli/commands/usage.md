# `sovrium usage` — How Many Bytes an Install Holds

> **Feature Area**: CLI - Operating an install
> **Command**: `sovrium usage [config] [--json] [--report <file>]`
> **Source**: `src/cli/commands/usage.ts`
> **E2E Specs**: `specs/cli/commands/usage.spec.ts`
> **Companion Stories**: [backup-restore.md](./backup-restore.md) (`US-CLI-COMMANDS-BACKUP-RESTORE` — reads the same install the same way, and counts S3 and database-stored files from the same catalogue); [instance.md](../../automations/actions/instance.md) (`US-AUTOMATIONS-ACTIONS-INSTANCE-CONTROL` — `instance/usage` runs this verb as the app, `-009` and `-010`)

---

## US-CLI-COMMANDS-USAGE: `sovrium usage` Answers How Many Bytes the Database and the Stored Files Take

**As a** person who hosts Sovrium apps, or runs one on a small server,
**I want to** ask an install how many bytes its database and its stored files take,
**so that** I can compare it with a plan's allowance or a disk's size without opening the database or walking a bucket by hand.

### What the verb reads

`sovrium usage` reads the install a `sovrium start` would boot — the same config, `DATABASE_URL`,
data directory and storage settings — and changes nothing: it applies no schema, starts no server
and writes nothing but the report it is asked for.

| Figure          | SQLite / local                                      | PostgreSQL / S3 / in the database                                                                                           |
| --------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `databaseBytes` | the database file plus its write-ahead log (`-wal`) | `pg_database_size` of the database `DATABASE_URL` names                                                                     |
| `filesBytes`    | the bytes of every file under the storage directory | the sizes the storage catalogue records for every stored file, whatever store its record names — the bucket is never listed |

On S3 or database storage, a file whose record still names another store (a file kept in the database before the app moved to S3, or one written on disk before) is counted: it is one of the app's files, and its bytes are somewhere the host keeps. An upload still in flight is not a stored file and is not counted. `sovrium storage transfer` is how such a file's record and bytes are brought to the server's store.

A link inside the storage directory is not followed: a file outside it is not the install's. A
figure that cannot be measured — a database that does not answer, a catalogue that cannot be read —
is `null`, never `0`, which would read as empty; `unmeasured` lists each such figure with the reason,
and the command still exits 0. A reason never carries a credential from the connection URL. Each measurement is bounded in time, the query included, so a database that hangs after accepting the connection is reported as timed out rather than holding the command (and the host's usage unit) open. The storage settings are read exactly as `sovrium start` reads them: a setting `start` refuses — local storage naming no directory — is refused here too, with the same message (DEC-948).

### Output

`--json` prints one object: `{ database, databaseBytes, storage, filesBytes, measuredAt,
unmeasured }`, with `database` one of `sqlite` and `postgresql` and `storage` one of `local`, `s3`
and `database`. `--report <file>` writes the same object to the file and prints no figure — the
form the host's one-shot usage unit runs. Without either, the figures are printed for a person.

### Out of scope for this version

- Listing an S3 bucket to count objects Sovrium did not record. The catalogue is what Sovrium wrote;
  an object put in the bucket by another tool is not counted, exactly as `sovrium backup` counts.
- A breakdown per table or per bucket.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                   | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-USAGE-001        | On SQLite with local storage, `usage --json` answers the database file with its write-ahead log and every stored file, follows no link out of the storage directory, and changes nothing                                    | ✅     |
| CLI-COMMANDS-USAGE-002        | `usage --report` writes the same figures to the named file and prints no figure of its own                                                                                                                                  | ✅     |
| CLI-COMMANDS-USAGE-003        | A database that cannot be reached is reported as unmeasured, never as zero, the stored files are still measured, and the command still succeeds                                                                             | ✅     |
| CLI-COMMANDS-USAGE-004        | With files in an S3 bucket, `usage` counts every file the storage catalogue records, whatever store its record names, without a request to the bucket; an upload in flight is not counted                                   | ✅     |
| CLI-COMMANDS-USAGE-005        | A database that completes the connection and never answers is reported as unmeasured and timed out within a bound, and the stored files are still measured                                                                  | ✅     |
| CLI-COMMANDS-USAGE-006        | `usage` reads the storage environment exactly as `start` does: local storage with no directory is refused naming `STORAGE_LOCAL_DIRECTORY`, and with no storage variable SQLite files are measured under the data directory | ✅     |
| CLI-COMMANDS-USAGE-REGRESSION | An install answers what it holds, to the terminal and to the usage unit, and says what it could not measure                                                                                                                 | ✅     |

### Implementation References

- **Reads the install like**: `src/cli/commands/backup.ts` and `src/application/use-cases/server/backup-programs.ts` (data directory, storage directory, catalogue count)
- **Consumer**: `instance/usage`, through the host's one-shot usage unit
- **E2E Spec**: `specs/cli/commands/usage.spec.ts`
