# `sovrium storage transfer` — Carry the Files Kept in the Database to the Store the Server Uses

> **Feature Area**: CLI - Operating an install
> **Command**: `sovrium storage transfer <store> [--yes]`
> **Source**: `src/cli/commands/storage.ts`, over `src/application/use-cases/buckets/store-transfer-programs.ts` and the storage providers in `src/infrastructure/storage/`
> **E2E Specs**: `specs/cli/commands/storage-transfer.spec.ts`
> **Decision**: DEC-1692 (the rulings that made this its own command), DEC-1693 (how it transfers, what it refuses, what usage and the quota count)
> **Companion Stories**: [storage-owed.md](./storage-owed.md) (`US-CLI-COMMANDS-STORAGE-OWED` — `sovrium storage owed`, `forget-owed` and `moved`, the commands beside it); [usage.md](./usage.md) (`US-CLI-COMMANDS-USAGE` — what `sovrium usage` counts)

---

## US-CLI-COMMANDS-STORAGE-TRANSFER: An operator carries the files kept in the database into the bucket or folder the server now uses

**As a** platform operator whose app on PostgreSQL kept its uploaded files in the database, and who has since set `STORAGE_PROVIDER` to S3 or a local folder,
**I want to** move every file the database holds into the store the server uses, with its record, in one command,
**so that** the files are served, counted and quota-checked from that store, and the database stops carrying their bytes.

### Why a command

An app on PostgreSQL keeps its files in the database until `STORAGE_PROVIDER` is set. Switching later leaves every existing file there, recorded there. The neighbouring commands do not carry them over: `sovrium storage moved` only re-records files the operator copied between two stores of the same kind, and refuses the database; `sovrium restore` under `STORAGE_PROVIDER=s3` writes the files to a local folder, not the bucket. The bytes sit in a database column the operator cannot copy without editing the engine's own tables, and each file's record has to change with its copy, file by file, so an interrupted move never leaves a file recorded on a store that does not hold it. That is the engine's job, run by whoever holds the database.

### Behavior

#### Where it looks

As every `sovrium storage` command: the database is the one the server would open (`DATABASE_URL`, else the SQLite file of the data directory), and the target is the store the `STORAGE_*` variables name, read exactly as the server reads them at boot. No server runs, and none is contacted.

#### What it does

`sovrium storage transfer bytea` names the source: the database store, spelt as `sovrium storage owed` spells it. For each file recorded on the source, one at a time, it:

1. writes the file's bytes to the target store, under the file's key, streamed (it never holds the whole set, or a whole large file, in memory);
2. reads them back and compares their size and SHA-256 with the source's;
3. in one database transaction, switches the file's record to the target store and deletes the database's copy of its bytes.

A file whose comparison fails is not switched: its record and its bytes stay on the database, and the command reports it and goes on with the next file, then exits 1 naming how many were not transferred. A delete still owed on the database is carried out there, not carried to the target. Records keep their ids, keys, buckets and uploaders, so links, attachments and access rules are unchanged.

An object already present at a file's key in the target (from a copy made by hand, or a run that stopped after step 1) is overwritten with the database's bytes and checked like any other: running the command again after any interruption resumes it, and a file is always recorded on exactly one store that holds its bytes.

In a terminal it asks first, naming the source, the target, the number of files and their total size; `--yes` skips the question. On success it prints one line, singular or plural by count, then the line naming the store it took for the server's, as the other `storage` commands do:

```console
$ sovrium storage transfer bytea --yes
Transferred 163 files (43.2 MB) from the database to s3:storage.example.com/uploads.
The server's store, read from the STORAGE_* variables: s3:storage.example.com/uploads.
```

It writes one audit entry, `storage.store.transferred`, made from the command line, with the source, the target and the counts (files and bytes). It prints no file name, key or credential.

PostgreSQL returns the space the bytes took to the disk only after a `VACUUM`; the manual says so.

#### What it refuses

It exits 1, names the reason, and changes nothing, when:

- a server is running on the data directory (the lock `sovrium stop` reads);
- the `STORAGE_*` variables cannot be read, so the target is unknown;
- the server's store is the database itself (nothing to transfer to);
- the source is not `bytea` (two folders or two buckets: copy the files, then `sovrium storage moved`);
- nothing is recorded on the source;
- there is no terminal and no `--yes`.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                     | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-STORAGE-TRANSFER-001        | With files kept in the database and the server's store now S3, `storage transfer bytea --yes` serves every file from the bucket with identical bytes, records it there, and empties the database of its bytes | ✅     |
| CLI-STORAGE-TRANSFER-002        | After a transfer, `sovrium usage --json` counts the transferred files in `filesBytes`                                                                                                                         | ✅     |
| CLI-STORAGE-TRANSFER-003        | A transfer that stopped part-way (a file already copied to the bucket, its record still on the database) resumes when run again, and no file is recorded on a store that does not hold it                     | ✅     |
| CLI-STORAGE-TRANSFER-004        | A running server, unreadable `STORAGE_*` variables, a server store that is the database, a source other than `bytea` or a source with no files: the command exits 1, names the reason and changes nothing     | ✅     |
| CLI-STORAGE-TRANSFER-005        | A completed transfer writes one `storage.store.transferred` audit entry from the command line, with the source, the target and the counts                                                                     | ✅     |
| CLI-STORAGE-TRANSFER-REGRESSION | An operator carries an app's files from the database to its bucket, resumes after a stop, and is refused where a transfer cannot run                                                                          | ✅     |

### Out of scope for this version

- Moving between two folders or two buckets: copy the files, then run `sovrium storage moved`.
- Moving from a bucket or a folder back into the database.
- Running while the server is up.

### Implementation References

- **Command**: `src/cli/commands/storage.ts` (the `transfer` verb beside `owed`, `forget-owed` and `moved`), its help text and `src/cli/commands/storage.docs.md`
- **Store identity and the configured store**: `src/infrastructure/storage/store-identity.ts`, `src/infrastructure/storage/store-rekey.ts`
- **Database store**: `src/infrastructure/storage/bytea-adapter.ts` (`system.file_storage_bytea`, `system.file_storage_metadata`)
- **Audit action**: `storage.store.transferred`, with its console label beside `storage.store.moved` (`src/admin/config/i18n/console.ts`, `fr-console.ts`)
