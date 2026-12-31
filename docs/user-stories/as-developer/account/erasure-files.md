# Erasure of Files

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/infrastructure/database/account-purge.ts` (sweep), `src/infrastructure/storage/owed-deletes.ts` (owed deletes)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `POST /api/account/delete`
> **E2E Specs**: `specs/account/erasure-files.spec.ts`
> **Decisions**: DEC-284 (every upload road records its uploader; erasure purges objects by owner)
> **Story**: [erasure-coverage.md](./erasure-coverage.md) — what erasure reaches across the census, and the residuals it names, files included

---

## US-ACCOUNT-ERASURE-FILES: Erasure of Files

**As a** developer,
**I want to** have account erasure remove every file the erased person stored,
on every upload road and every storage provider, with its catalog row and its
bytes, and keep owing a delete the store refused until it is carried out,
**so that** nothing she uploaded stays at rest after her erasure, while every
file another person uploaded stands.

### Overview

[Erasure Coverage](./erasure-coverage.md) specifies what erasure reaches across
the tables that reference a person. This story specifies its reach into the
file stores: the objects she uploaded through the upload route, a signed upload
URL, an inline attachment, a form or a comment, and the deletes a store owes
after it refused one. The files that name no uploader, and the edges of the
owed-delete ledger, are listed with the named residuals there.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                        | Status |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-DELETE-025 | A file uploaded through the API is catalogued against its uploader, and erasure removes the catalog row with its stored bytes                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-041 | Erasure removes a file the erased person uploaded to a bucket through the upload route, its catalog row and its bytes, on every storage provider                                                                                 | ✅     |
| API-ACCOUNT-DELETE-082 | Erasure removes the files the erased person attached to comments, bytes included, and a colleague's attached file stays                                                                                                          | ✅     |
| API-ACCOUNT-DELETE-083 | A comment a colleague left on a record deleted with the account goes with the record, its file included, and the colleague's comment on a record that stays is kept                                                              | ✅     |
| API-ACCOUNT-DELETE-042 | Erasure removes a file the erased person stored through a signed upload URL she minted, its catalog row and its bytes                                                                                                            | ✅     |
| API-ACCOUNT-DELETE-043 | Erasure removes a file the erased person attached inline to a record she wrote, with the record, its catalog row and its bytes                                                                                                   | ✅     |
| API-ACCOUNT-DELETE-044 | Erasure leaves the file another person uploaded to the same bucket, still attributed to her and still readable byte for byte                                                                                                     | ✅     |
| API-ACCOUNT-DELETE-045 | Erasure removes a file the erased person sent through a form while signed in, its catalog row and its bytes, on every storage provider                                                                                           | ✅     |
| API-ACCOUNT-DELETE-051 | Under the full analytics profile, erasure hard-deletes the form-submission events of the erased person's submissions, with the submission id and the identifier they carry; another person's event stays                         | ✅     |
| API-ACCOUNT-DELETE-052 | A file whose bytes the store refused to delete during an erasure stays owed: the next erasure sweep deletes it once the store accepts, and nothing of it stays at rest                                                           | ✅     |
| API-ACCOUNT-DELETE-053 | A delete owed on one store stays owed while the server runs on another, and is carried out once the first store is configured again, so changing the storage setting never drops an erasure                                      | ✅     |
| API-ACCOUNT-DELETE-054 | A file erased after the server moved to another upload directory is owed a delete on the directory it was written to, and is deleted once that directory is configured again                                                     | ✅     |
| API-ACCOUNT-DELETE-055 | A file erased after the server moved from an object store to the local disk is owed a delete on that object store, named by its host and bucket and never a credential, and is deleted once the object store is configured again | ✅     |
| API-ACCOUNT-DELETE-056 | A file erased after its upload folder was moved, with its files, to another path is deleted from the folder where it now lives, and nothing is owed on the path the folder had before                                            | ✅     |
| API-ACCOUNT-DELETE-057 | A file erased after its upload folder was copied to a new disk without its hidden store mark is deleted from the copy, which is recognised as the store its files were written to                                                | ✅     |
| API-ACCOUNT-DELETE-059 | A delete owed for an upload whose answer timed out waits ten minutes before the next sweep carries it out, so the abandoned request cannot land after it; a delete owed with no wait is carried out by that same sweep           | ✅     |
| API-ACCOUNT-DELETE-113 | Erasure leaves the records a table keeps by law, with the files she attached, takes her name off them, and deletes hers whose years are over                                                                                     | ✅     |

### Implementation References

- **API-ACCOUNT-DELETE-025.** The test uploads through
  `POST /api/buckets/system/files`, so it proves both that the catalog row names
  its uploader and that erasure removes it. It is a standalone test, outside the
  census fixture.
- **API-ACCOUNT-DELETE-041 … -044 — every road records its uploader, erasure
  removes objects by owner (DEC-284).** The upload route, a signed upload
  (attributed to the person who SIGNED the URL — the PUT carries no session),
  an inline attachment in a record write, the avatar and the console's admin
  upload each record the signed-in uploader on the catalog row. Erasure reads
  the subject's keys before its transaction, deletes their catalog rows inside
  it (the bytea payload cascades), and after it commits deletes the objects
  from the local filesystem or the object store and evicts their cached
  transforms — the order the avatar already used, so a rolled-back erasure
  never destroys a file. A bystander's object in the same bucket stands
  (`-044`). On Postgres the specs keep the bytes in the database; on SQLite on
  the local filesystem, where `-041` looks for the file on disk.

- **API-ACCOUNT-DELETE-052 — a refused delete is owed (DEC-1304).** The catalog
  row goes inside the erasure's transaction and the bytes after it commits. The
  key of every removed row is written to a ledger of owed deletes in the same
  transaction, and every erasure sweep, the hourly maintenance and the boot
  retry it until the store confirms. The spec makes the local filesystem refuse
  for every user, root included (a directory takes the file's path, so `unlink`
  fails), lifts the fault after the erasure, and proves the next sweep deletes
  the bytes.

- **API-ACCOUNT-DELETE-053 — a debt belongs to the store it was owed on
  (DEC-1307).** Each entry records its store (provider and location), a retry
  acts only on its own store's entries, and the others stay owed until that store
  is configured again. The spec owes a delete on one local directory, reboots the
  same database on another directory and sweeps (the debt must survive), then
  reboots on the first directory and sweeps (the bytes must go). A directory move
  stands in for every store change: it runs on SQLite without an object store.

- **API-ACCOUNT-DELETE-059 — a delete owed for a timed-out upload waits for
  the abandoned request (DEC-1502).** An upload to an object store answers
  within 120 seconds, but the store's client cannot cancel its request, which
  may still land after the failure is answered. The key is owed a
  delete when the upload times out; a sweep that ran before
  the request lands would find nothing, so such a delete
  carries the earliest time it may run, ten minutes after the deadline, and
  every sweep skips it until then. The spec seeds the ledger the way such an
  upload leaves it (bytes on disk at a key no row describes, an entry whose
  time has not come) beside a debt with no wait, runs a sweep, and asserts the
  first bytes and entry stay while the second are gone. That a timed-out
  upload sets the wait is held by the storage unit tests, since the deadline
  is two minutes and a request cannot be held open that long in an E2E run.

- **API-ACCOUNT-DELETE-113 — a record kept by law outlives the account of whoever
  filed it, in every app with accounts (DEC-2144).** `tables[].legalKeep` is
  accepted in any app with accounts, with or without `auth.organizations`
  (DEC-2040, point 31): until its date, the record stays with every file it names,
  in an attachment field or in its text, and her name is taken off it. Past its
  date it is treated as any other record. A record whose date is empty is counted
  from the day of the erasure, so it stays. The refusals are those of an app
  serving organisations: beside `retention`, on a field that is no date, with a
  required person or a required link to a table keeping nothing. An app with no
  accounts refuses the key: nobody is ever erased from it.
  with the key left out, both bills go with her account.

---

## Regression Tests

| Spec ID                                  | Workflow                                                                                                                                                                                                                     | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-ACCOUNT-DELETE-FILES-REGRESSION`    | The subject stores files on every road beside a bystander's, and a store refuses or moves; erasure removes each of hers, catalog row and bytes, owes each refused delete until the store accepts, and leaves the bystander's | `[ ]`  |
| `API-ACCOUNT-DELETE-UPLOADS-REGRESSION`  | The subject uploads one object per road beside a bystander's; erasure removes each of hers, catalog row and bytes, and leaves the bystander's                                                                                | `[ ]`  |
| `API-ACCOUNT-DELETE-CENSUS-REGRESSION-2` | The subject sends a scan through a ledger-only form while signed in; erasure removes it, catalog row and bytes                                                                                                               | `[ ]`  |
