# `sovrium storage owed` and `sovrium storage forget-owed` — File Deletes a Server Can No Longer Carry Out

> **Feature Area**: CLI - Operating an install
> **Commands**: `sovrium storage owed [--json]`, `sovrium storage forget-owed <store> [--yes]`, `sovrium storage moved <store> [--yes]`
> **Source**: `src/cli/commands/storage.ts`, over `src/application/use-cases/buckets/owed-deletes-programs.ts` and `src/infrastructure/filesystem/owed-deletes-ledger-live.ts`
> **E2E Specs**: `specs/cli/commands/storage-owed.spec.ts`
> **Decision**: DEC-1434 (with DEC-1433, which makes most new debts land on a store the server can name); DEC-1435 (a local store is known by a mark in its folder, and `sovrium storage moved`)
> **Companion Stories**: [erasure-files.md](../../account/erasure-files.md) (`US-ACCOUNT-ERASURE-FILES` — what erasure owes a store after a refused delete, API-ACCOUNT-DELETE-052 to -055); [backup-restore.md](./backup-restore.md) (`US-CLI-COMMANDS-BACKUP-RESTORE` — a restore keeps each owed delete on the store that holds its bytes)

---

## US-CLI-COMMANDS-STORAGE-OWED: An operator sees the file deletes still owed per store, and forgets those of a store she has emptied herself

**As a** platform operator who changed storage provider, moved the upload directory or retired a bucket,
**I want to** see which stores still owe file deletes and, once I have deleted those files from a store myself, tell the server so,
**so that** the server stops counting deletes it can never carry out, while the deletes of the store it uses are never dropped.

### Why a command, and why it is the operator's

When a file is deleted, or a person's account is erased, the bytes are deleted from the store that held them. If that store refused, or the server was pointed at another store meanwhile, the delete stays owed until that store confirms it, and the server log counts those deletes at every start and every sweep, naming the store and never a file. A store that will never be configured again (a bucket retired for good, a disk that no longer exists, a debt recorded before files remembered their store) keeps that count forever, even after the operator has deleted the files by hand.

Forgetting a delete is dropping a promise made on someone's behalf, possibly an erased person's. So it is a command run on the machine, by whoever holds the database, for one named store at a time, recorded in the audit log, and refused for the store the server uses: that store's deletes are still carried out by the next sweep.

### Behavior

#### Where it looks

The database is the one the server would open: `DATABASE_URL` when set, otherwise the SQLite file in the data directory (`SOVRIUM_DATA_DIR`, else `./.sovrium`). The configured store is the one the `STORAGE_*` variables name, read exactly as the server reads them at boot. No server needs to run, and none is contacted.

#### `sovrium storage owed`

One line per store with deletes still owed, with the count and what happens to them:

```
Owed file deletes, by store:

  s3:minio.atelier.example/old-uploads   2   another store: carried out once it is configured again
  local:/srv/atelier/.sovrium/storage    1   configured: carried out by the next sweep
  local:unknown-location                 1   unreachable: delete these files yourself, then run sovrium storage forget-owed local:unknown-location
```

Stores are listed by count, largest first. A store is shown by its identity: `local:` and its directory, or `s3:` and its endpoint's host and bucket, never a key, a file name or a credential. With nothing owed, it prints `No file deletes are owed.` Both exit `0`.

`--json` prints `{ "stores": [{ "store": "…", "owed": 2, "state": "elsewhere" }] }`, `state` being `configured`, `elsewhere` or `unreachable`.

#### `sovrium storage forget-owed <store>`

Removes every delete owed on that store, named exactly as `owed` prints it. In a terminal it asks for confirmation first, naming the store and the count; `--yes` skips the question. On success:

```
Forgot 2 owed file deletes on s3:minio.atelier.example/old-uploads.
```

and the audit log gains one entry, `storage.owed-deletes.forgotten`, naming the store and the count. A delete owed again on that store while the command ran stays owed.

#### Refusals

Each exits `1` and removes nothing:

- no store named;
- the named store is the configured one (its deletes are carried out by the next sweep);
- the `STORAGE_*` variables cannot be read, so the configured store is unknown;
- nothing is owed on the named store (the refusal lists the stores that have deletes owed);
- no terminal to confirm in, and no `--yes`.

#### `sovrium storage moved <store>` (DEC-1435)

A local upload folder is known by a mark it keeps in a hidden file, `.sovrium-store`, so moving or remounting it with its files needs no command. An object store is known by its endpoint's host and its bucket, so reaching the same bucket under a new endpoint name, or copying its objects into another bucket, gives its files a second name. `moved` records that every file and every owed delete recorded on `<store>` is now in the configured store: in one transaction with its audit entry (`storage.store.moved`, with the store moved from and the counts), it re-keys them to the configured store, then prints

```
Moved 3 files and 1 owed delete from s3:minio.atelier.example:9000/proofs to s3:storage.atelier.example/proofs.
```

and the line naming the store it took for the server's. In a terminal it asks first, naming both stores and the counts, and saying to run it only once every file is in the configured store; `--yes` skips the question. When the configured upload folder has no mark yet and `<store>` is a local mark, it writes that mark into the folder instead, changing no record, and prints `<folder> is now the store <store>.` It first looks in the folder for files of the stores the catalog records, as a server does at its first start on a folder with no mark: when the folder holds files of another store, it refuses, naming that store and how many of its files it found, and writes no mark. The mark it writes is recorded in the audit log like a move (`storage.store.moved`, with the folder's store, the store named, its counts and that a mark was written), and the entry is written before the mark.

It refuses, exits `1` and changes nothing when no store is named, when the store is the configured one, when the `STORAGE_*` variables cannot be read, when the store is of another provider than the configured one (a move between providers re-uploads every file, which this command does not do), when nothing is recorded on it (the refusal lists the stores files or deletes are recorded on), and without a terminal or `--yes`. It never prints a key or a file name.

One failure exits `1` after something was recorded: when `moved` has written its audit entry and then cannot write the folder's store mark, it says so and exits `1`. The help text's line for exit code `1` therefore reads `Refused or failed. Nothing was changed, unless the output says the audit entry was recorded.` ([DEC-1504](../../../decisions.md), `CLI-STORAGE-OWED-011`).

### Example Invocations

```bash
# What is still owed, and where
sovrium storage owed

# The old bucket was emptied by hand: stop counting its deletes
sovrium storage forget-owed s3:minio.atelier.example/old-uploads --yes

# The bucket's endpoint was renamed: its files are where they were
sovrium storage moved s3:minio.atelier.example:9000/proofs --yes
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                           | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-STORAGE-OWED-001        | `sovrium storage owed` lists each store that has file deletes owed, with its count and whether it is the configured store, another store or unreachable, and never a file                                           | ✅     |
| CLI-STORAGE-OWED-002        | `sovrium storage forget-owed <store> --yes` removes exactly that store's owed deletes, prints their count, and records the count in the audit log                                                                   | ✅     |
| CLI-STORAGE-OWED-003        | `sovrium storage forget-owed` refuses the configured store and removes nothing                                                                                                                                      | ✅     |
| CLI-STORAGE-OWED-004        | `sovrium storage forget-owed` refuses a store that owes nothing, listing the stores that do, and refuses without a terminal or `--yes`, removing nothing                                                            | ✅     |
| CLI-STORAGE-OWED-005        | `sovrium storage owed` says no file deletes are owed when there are none, and `forget-owed` refuses when the storage variables cannot be read                                                                       | ✅     |
| CLI-STORAGE-OWED-006        | `sovrium storage moved <store> --yes` records that the files and owed deletes of a store reached under an old endpoint name are in the configured store, prints their counts, and records the move in the audit log | ✅     |
| CLI-STORAGE-OWED-007        | `sovrium storage moved` refuses the configured store, a store of another provider, a store nothing is recorded on and a run without a terminal or `--yes`, changing nothing                                         | ✅     |
| CLI-STORAGE-OWED-008        | `sovrium storage moved <local store> --yes` makes a configured upload folder that has no store mark yet that store, by writing its mark, without changing any record                                                | ✅     |
| CLI-STORAGE-OWED-009        | `sovrium storage moved <local store>` refuses to mark a configured upload folder that holds files of another store, naming that store and how many of its files are there, and changes nothing                      | ✅     |
| CLI-STORAGE-OWED-010        | `sovrium storage moved <local store> --yes` that marks a configured upload folder records in the audit log which folder became that store, with its files and owed deletes                                          | ✅     |
| CLI-STORAGE-OWED-011        | `sovrium storage --help` says exit code 1 means refused or failed, with nothing changed unless the output says the audit entry was recorded                                                                         | ✅     |
| CLI-STORAGE-OWED-REGRESSION | An operator lists the owed deletes, forgets those of a retired store, and the store the server uses keeps its own                                                                                                   | ✅     |

### Implementation References

- Ledger rows: `src/infrastructure/storage/owed-ledger.ts` (entries are key, store and token; a clear removes an entry only while it holds the token the clearing read)
- Store identities and the configured store: `src/infrastructure/storage/store-identity.ts` (`configuredStore`, `localStoreIdentity`, `s3StoreIdentity`)
- The sweep's lines this command quiets: `elsewhereLine` in `src/infrastructure/storage/owed-deletes.ts`
- Command: `src/cli/commands/storage.ts` (`--help` text in `src/cli/runtime/storage-help.ts`); rules: `src/application/use-cases/buckets/owed-deletes-programs.ts`; the port `src/application/ports/services/owed-deletes-ledger.ts` and its Live `src/infrastructure/filesystem/owed-deletes-ledger-live.ts`, which removes the entries and appends the audit row in one transaction
- Audit entry: the action catalog `src/domain/models/api/admin/audit-log/action-catalog.ts`, the transport enum `src/domain/models/api/admin/audit-log/entry.ts` (`cli`)
- The local store's mark: `src/infrastructure/storage/store-mark.ts` (read, exclusive write, what a folder with no mark is), prepared at boot by `src/infrastructure/storage/local-store-preparation.ts`
- `moved`: the rules in `src/application/use-cases/buckets/store-move-programs.ts`; the re-key of file rows, owed deletes and holds in `src/infrastructure/storage/store-rekey.ts`, run with the audit row in one transaction by the ledger's Live
- Database resolution without a server: `src/cli/runtime/install-sources.ts`, as `usage` does it
- E2E spec: `specs/cli/commands/storage-owed.spec.ts`
