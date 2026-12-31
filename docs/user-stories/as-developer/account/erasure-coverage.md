# Erasure Coverage

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/infrastructure/database/account-purge.ts` (sweep), `src/infrastructure/database/account-purge-coverage.ts` (census), `src/infrastructure/database/activity-log-retention.ts` (retention executor)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `POST /api/account/delete`
> **E2E Specs**: `specs/account/erasure-coverage.spec.ts`
> **Story**: [erasure-files.md](./erasure-files.md) — the files erasure removes from the stores, on every road, and the deletes a store owes after it refused one
> **Decisions**: DEC-284 (every upload road records its uploader; erasure purges objects by owner)

---

## Overview

[Account Deletion & Erasure](./account-deletion.md) specifies the erasure
_endpoint_ — the grace period, the confirmation, the audit event. This story
specifies its _reach_: which of the tables that reference a user actually lose
their rows when the sweep runs, and which deliberately do not.

### The census, and its four verdicts

The reach is declared in a census,
`src/infrastructure/database/account-purge-coverage.ts`, checked mechanically
against the live Drizzle schema by `account-purge-coverage.test.ts`. Any table
carrying a foreign key to `auth.user`, or a bare user-shaped column, appears
there with an explicit verdict, so adding a user-referencing table without
classifying it fails `bun run quality`.

| Verdict   | Meaning                                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `delete`  | The rows are the user's own content; `purgeAccount` physically removes them. Named even where a foreign key would already cascade.          |
| `cascade` | Removed by an `ON DELETE CASCADE` when the parent row goes, and not separately named in the purge SQL — so flipping a cascade off shows up. |
| `shed`    | The row belongs to somebody else, or is a live authorization a third party depends on. The identifier is removed and the row stands.        |
| `exempt`  | No linkage to purge, or a deliberate retention — each with a stated reason, because an exemption without a reason is an omission.           |

**Over-deletion is a failure mode too.** Deleting a row-level grant because its
_issuer_ closed their account would revoke a third party's live access; deleting
a published short link because its author left would break traffic other systems
depend on. Those columns are `shed`, not `delete`, and the tests assert the row
_survives_.

### What the sweep does not reach

These categories are outside the sweep. They are stated in the census, in the
manual's [`src/docs/operations/gdpr-privacy.md`](../../../../src/docs/operations/gdpr-privacy.md)
(published as the `gdpr-privacy` docs article), and here:

- **Files that name no uploader.** Erasure removes every object catalogued
  against the erased person (`API-ACCOUNT-DELETE-025`, `-041` … `-044`). An object written with no signed-in person behind it — an
  anonymous form's attachment, a file an automation or `sovrium seed` wrote —
  names nobody, and is not reached. A file a signed-in person sends through a
  form is attributed to her, and removed with her account
  (`API-ACCOUNT-DELETE-045`, [DEC-294](../../decisions.md)).
- **An object store that refuses the delete.** Storage is not transactional,
  so the objects are removed after the erasure commits. A delete the store refuses stays owed and is
  retried until the store accepts (`API-ACCOUNT-DELETE-052`,
  [DEC-1304](../../decisions.md)), on the store it was owed on even after the
  operator configures another one (`API-ACCOUNT-DELETE-053`,
  [DEC-1307](../../decisions.md)). The limits
  (DEC-1307 decisions 4, 10 and 11) are:
  - an object written by hand straight into the store at a key Sovrium was
    writing, after the store reported it free, can be taken for the engine's
    own bytes;
  - the debts of a store that is never configured again stay owed, counted in
    the server log, until the operator removes those objects. A file records
    the store it was written to ([DEC-1433](../../decisions.md),
    `API-ACCOUNT-DELETE-054`, `-055`), so a row removed after any store change
    is owed on that store, by name, and carried out once it is configured
    again. A row written before stores were recorded names only its provider:
    removed after a change of provider, it is owed on
    `<provider>:unknown-location`, which no configuration matches, and that
    debt is never carried out or cleared automatically; the erased person's
    completion line keeps counting it, which is true. Once the operator has
    emptied such a store by hand, `sovrium storage forget-owed` drops its debts
    ([DEC-1434](../../decisions.md), `US-CLI-COMMANDS-STORAGE-OWED`);
  - a local folder moved, renamed or remounted with its files is the same
    store, because its identity is a mark kept in the folder, and a folder
    copied without that hidden file is recognised by its files
    ([DEC-1435](../../decisions.md), `API-ACCOUNT-DELETE-056`, `-057`). An object store is still named by its endpoint's host and its
    bucket: after an endpoint rename, deletes of files written before it stay
    owed under the old name until the operator runs `sovrium storage moved`,
    and a replace that fails after sending while the server runs on another
    bucket than the file's can leave its bytes there, no longer deleted, so
    that a second name never costs a live file;
  - an upload to an object store that timed out is owed a delete that waits
    ten minutes for the abandoned request ([DEC-1502](../../decisions.md),
    `API-ACCOUNT-DELETE-059`); a request the store's client keeps open longer
    can still land after that delete;
  - a crash between a local exclusive create and the recorded send leaves an
    empty file at the key, owed by nothing, whose name can carry the uploader's
    file name;
  - an object store's abandoned multipart upload leaves parts no key-level
    delete reaches; a lifecycle rule on the bucket removes them;
  - one bucket reached through a virtual-hosted and a path-style endpoint is
    two store identities (a debt stays owed, logged, under the other spelling),
    and two stores behind one host that differ only by a path prefix share one.

A file replaced while a delete or an erasure removes its row leaves nothing:
the replace never re-creates the row, owes its own bytes, and is
answered `409` ([DEC-1322](../../decisions.md) decisions 1 to 4).
The same holds for a key another writer creates between the delete and the replace's
bytes: the replace holds its key until it answers, so that create is
refused, the newcomer's file is never overwritten, and an erased person's
own replace leaves none of her bytes at rest ([DEC-1413](../../decisions.md)).

- **A backup restored elsewhere.** Every restore, whatever database it
  restores into, leaves in the backup the files it still owes a delete and the
  uploads that were in progress, and carries each debt unchanged, owed on the
  store it was owed on (`CLI-BACKUP-RESTORE-033` … `-035`, `-037`, `-038`,
  [DEC-1322](../../decisions.md), [DEC-1432](../../decisions.md)). The old
  store and the archive itself still hold those bytes until the operator
  deletes them there. A file the restore writes back records the store it was
  written to, so its delete is owed there ([DEC-1433](../../decisions.md)).
- **Webhook deliveries naming a person only in typed text.** A delivery is filed
  under the accounts its record names, and goes with them; nothing ties one that
  names her in free text to her account. It stays until seven days after it
  settles.
- **AI index entries of what stays.** The erasure removes the entries drawn from
  the records it removes, on both engines (`API-ACCOUNT-DELETE-077` on SQLite).
  An entry of a knowledge document, or of a record that stays, is kept: its text
  is still there.

---

## US-ACCOUNT-ERASURE-COVERAGE: Erasure Coverage

**As a** developer,
**I want to** have account erasure reach every table the census classifies as
the subject's own — and shed rather than destroy the rows that belong to other
people — with the boundary of what it does not reach stated explicitly,
**so that** an operator answering a GDPR Art. 17 request knows exactly what the
platform removed on their behalf and what remains theirs to handle.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                                                                                     | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-DELETE-029 | A custom-named `created-by` field is resolved by field type, so its records are both exported and erased rather than silently missed                                                                                                                                                                                                                          | ✅     |
| API-ACCOUNT-DELETE-030 | The one-year activity-log retention actually deletes expired rows, rather than only hiding them from the record-history read path                                                                                                                                                                                                                             | ✅     |
| API-ACCOUNT-DELETE-035 | Every automation run that read a record of the erased person keeps its steps, statuses and timings, loses every value it captured or produced, is marked as erased, and leaves the operator search                                                                                                                                                            | ✅     |
| API-ACCOUNT-DELETE-036 | A user field naming the erased person on a record somebody else wrote is emptied; the record stands, and the lookups and formulas reading the field follow                                                                                                                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-037 | The last-editor and deleted-by stamps naming the erased person on records somebody else wrote are emptied, live or trashed, and the lookups reading them follow                                                                                                                                                                                               | ✅     |
| API-ACCOUNT-DELETE-038 | The access grants the erased person held are deleted, and the grants she issued keep granting without naming her, on both database engines                                                                                                                                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-039 | The records the config deletes with the erased person's own records (`onDelete: 'cascade'`) are removed with them, and the runs that read them are scrubbed                                                                                                                                                                                                   | ✅     |
| API-ACCOUNT-DELETE-040 | A run whose agent read a record of the erased person is scrubbed, and a run whose agent read only somebody else's records is left as it was                                                                                                                                                                                                                   | ✅     |
| API-ACCOUNT-DELETE-047 | Erasure removes the erased person from every `user` field holding several people on records somebody else wrote, keeping the others in their order; a list that named only her names no one, and a list that never named her is untouched                                                                                                                     | ✅     |
| API-ACCOUNT-DELETE-076 | Erasure removes from the operator search every entry drawn from the erased person's records, on both database engines, and a colleague's entries stay                                                                                                                                                                                                         | ✅     |
| API-ACCOUNT-DELETE-077 | On SQLite, erasure removes the AI index entries drawn from the erased person's records, and a colleague's entries stay                                                                                                                                                                                                                                        | ✅     |
| API-ACCOUNT-DELETE-078 | Erasure removes every invitation addressed to the erased person's address, on both database engines, and an invitation to someone else stays                                                                                                                                                                                                                  | ✅     |
| API-ACCOUNT-DELETE-080 | Erasure removes, as it completes, the AI field statuses and proposals and the translation memory of the erased person's records, on both database engines, and a colleague's stay                                                                                                                                                                             | ✅     |
| API-ACCOUNT-DELETE-081 | Erasure removes every pending sign-in link sent to the erased person's address, on both database engines, and a colleague's pending sign-in link stays                                                                                                                                                                                                        | ✅     |
| API-ACCOUNT-DELETE-050 | Erasure hard-deletes the person's read positions, her last-seen time, her notifications and her notification preferences; a colleague's stay, including a notification the erased person's comment caused                                                                                                                                                     | ✅     |
| API-ACCOUNT-DELETE-058 | Erasing a person whose records link to each other in a cycle, one link of which is required, removes every record of hers and leaves a colleague's linked records as they were; the erasure completes or changes nothing                                                                                                                                      | ✅     |
| API-ACCOUNT-DELETE-115 | Erasing a person whose records link to one another, within one table or between two, completes in tables that hold a computed field, on both database engines: every record of hers is removed, and a colleague's linked records stay as they were                                                                                                            | ✅     |
| API-ACCOUNT-DELETE-062 | Erasure scrubs a run that captured a record of the erased person before its table was renamed in the config under the id its author wrote                                                                                                                                                                                                                     | ✅     |
| API-ACCOUNT-DELETE-063 | A run that called another run and waited for it is scrubbed when the called run read a record of the erased person, even when the called run keeps a `minimal` or `none` history; the called `minimal` run keeps no reference to her record once it ended, and nothing of hers                                                                                | ✅     |
| API-ACCOUNT-DELETE-064 | Erasure scrubs a run that captured a record of the erased person when the table is named with capitals and a space, and leaves a colleague's run untouched                                                                                                                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-065 | A run another automation started with `automation/call`, or with a request to the app's own webhook, is scrubbed when its caller had read a record of the erased person before handing it a value, even when the caller keeps a `minimal` history; a colleague's chain is untouched                                                                           | ✅     |
| API-ACCOUNT-DELETE-066 | A failure handler that received the error of a run which read a record of the erased person is scrubbed, and the handler of a colleague's failed run is untouched                                                                                                                                                                                             | ✅     |
| API-ACCOUNT-DELETE-067 | A run that kept the answer of the app's own webhook is scrubbed when the webhook's run read a record of the erased person, and a run that kept the answer about a colleague's record is untouched                                                                                                                                                             | ✅     |
| API-ACCOUNT-DELETE-068 | A run keeping a `minimal` history that resumed after a long wait and then failed is scrubbed when it read a record of the erased person, and so is the failure handler that received its error; a colleague's run and its handler are untouched                                                                                                               | ✅     |
| API-ACCOUNT-DELETE-069 | A run handed a value by a caller that took it from a called run keeping a `minimal` history is scrubbed when the called run read a record of the erased person; a colleague's chain is untouched                                                                                                                                                              | ✅     |
| API-ACCOUNT-DELETE-070 | A run started by a call made after its caller resumed from a long wait, at the top level or inside a loop item, is scrubbed when the caller read a record of the erased person before the wait; a colleague's runs are untouched                                                                                                                              | ✅     |
| API-ACCOUNT-DELETE-071 | A run started by a request to the app's own manual-trigger endpoint, and the run that kept its answer, are scrubbed when the run on the other side read a record of the erased person, whatever history the answering run keeps; a colleague's are untouched                                                                                                  | ✅     |
| API-ACCOUNT-DELETE-072 | A run keeping a `minimal` history that fails keeps its error, so it stays indexed against the records it read and is scrubbed when one is the erased person's; a colleague's failed run is untouched                                                                                                                                                          | ✅     |
| API-ACCOUNT-DELETE-073 | A run started by a request to the app's own page-button endpoint, and the run that kept its answer, are scrubbed when the run on the other side read a record of the erased person, whatever history the answering run keeps; a colleague's are untouched                                                                                                     | ✅     |
| API-ACCOUNT-DELETE-085 | Every run that keeps the erased person as who started it, by a webhook called signed in or with an API key, by an edit of a colleague's record or by a form sent signed in, is scrubbed; a colleague's runs are untouched                                                                                                                                     | ✅     |
| API-ACCOUNT-DELETE-086 | A run waiting on a delay or an approval that keeps the erased person as who started it is cancelled and its request closed (`409`), so no later step acts for her; a colleague's waiting runs carry on                                                                                                                                                        | ✅     |
| API-ACCOUNT-DELETE-087 | A replay of a run that keeps the erased person as who started it is scrubbed with it, whoever asked for the replay; the replay of a colleague's run is untouched                                                                                                                                                                                              | ✅     |
| API-ACCOUNT-DELETE-088 | A run handed the erased person's name by a run that keeps her as who started it is scrubbed, whether it was called, even from a run keeping a `minimal` history, or keeps the error of a failed run; a colleague's chains are untouched                                                                                                                       | ✅     |
| API-ACCOUNT-DELETE-089 | A recorded run is scrubbed, whichever version recorded it, when the starter it keeps is the erased person; a colleague's run of the same age is untouched                                                                                                                                                                                                     | ✅     |
| API-ACCOUNT-DELETE-090 | The run a comment started is scrubbed when the erased person wrote the comment or it mentions her, whoever wrote it; the run of a comment that names nobody is untouched                                                                                                                                                                                      | ✅     |
| API-ACCOUNT-DELETE-091 | The run an account event started (a sign-up, for instance) is scrubbed when the account it is about is the erased person's; a colleague's is untouched                                                                                                                                                                                                        | ✅     |
| API-ACCOUNT-DELETE-092 | A run a colleague started on a record the erased person had edited before, or that had been handed to her before, is scrubbed although the record no longer names her; a run that never named her is untouched                                                                                                                                                | ✅     |
| API-ACCOUNT-DELETE-093 | A run a colleague started that waits on a delay or an approval, and whose trigger names the erased person, is cancelled and its request closed (`409`), so no later step writes about her; the others carry on                                                                                                                                                | ✅     |
| API-ACCOUNT-DELETE-094 | The daily run sweep empties a run that still names a person erased earlier, and cancels it when it waits, whatever the retention window; a second sweep changes nothing, and a colleague's runs are untouched                                                                                                                                                 | ✅     |
| API-ACCOUNT-DELETE-095 | The first start after an upgrade empties the runs that still name a person erased earlier, with nobody asking for the sweep                                                                                                                                                                                                                                   | ✅     |
| API-ACCOUNT-DELETE-096 | The run sweep empties nothing for an account whose erasure is not on record, for an id that never was an account, or for a person who has an account today                                                                                                                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-097 | A run that only lists the erased person among a thread's participants loses her address, in the list and wherever a value holds it as a word of its own, and keeps the other participants, its values, steps and timings; a waiting one goes on without her; the daily run sweep does the same after an earlier erasure; a run on another thread is untouched | ✅     |
| API-ACCOUNT-DELETE-098 | Once a person's account is erased, by its schedule or by an administrator, the activity still tells how the agent calls she approved or rejected were decided and names nobody (`actor: null`), at once and on every server of the app, for an administrator and for whoever asked, on both database engines; a colleague's decision keeps its author         | ✅     |

#### A sign-in link names its address in its value (`-081`)

The sign-in link plugin files each link under the digest of its token
(`magic-link:<digest>`), so its identifier names nobody; the row's value is the
envelope `{"type":"magic-link","email":"<address>",…}`, written in clear. The
erasure finds the rows by that value: every `magic-link:` row whose envelope's
`email` is her address, compared case-insensitively, is deleted with the rest
of her pending tokens (DEC-1798).

#### Covered inside the coverage regression

Seven further criteria are asserted as `test.step()` sections of
`API-ACCOUNT-DELETE-CENSUS-REGRESSION` rather than as standalone tests. They
share one fixture — a person who has accumulated a footprint across every
surface the census names, then been purged — and splitting them would mean seven
server boots to establish the same state.

| Step ID                | Criterion                                                                                                                                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API-ACCOUNT-DELETE-023 | Post-window purge leaves the change feed no orphaned record snapshot — `system.activity_logs` rows are deleted, not `user_id`-orphaned (GDPR Art. 17)                                                |
| API-ACCOUNT-DELETE-024 | Post-window purge leaves no ownerless bearer token: `auth.oauth_access_token` rows go before the user row, so the `ON DELETE SET NULL` never fires                                                   |
| API-ACCOUNT-DELETE-026 | Post-window purge hard-deletes the erased user's AI tool-call transcript, prompt and record payloads included (GDPR Art. 17)                                                                         |
| API-ACCOUNT-DELETE-027 | Post-window purge sheds the author from a published short link and the link keeps redirecting — erasure must not break live third-party traffic                                                      |
| API-ACCOUNT-DELETE-028 | The tables the census names as cascade-removed really lose their rows: conversations, derived facts, favourites and authored records are all gone                                                    |
| API-ACCOUNT-DELETE-046 | An action an agent took for the erased person, which names her only by address, is deleted from the AI activity feed; the same agent's action for a colleague stays                                  |
| API-ACCOUNT-DELETE-049 | Erasure removes the person's pending verification and invitation tokens, such as a password-reset link or an invitation sent to her; another person's tokens, including an invitation she sent, stay |

#### Covered by a unit test

Three criteria are races between two requests, which no end-to-end fixture can
hold open, so they are proven by unit tests rather than by specs.

The last two are about consistency when a person is erased while she is still
writing. Both transactions want the same rows, and the database may settle the
conflict by aborting one of them — a deadlock on PostgreSQL, a serialization
failure under a stricter isolation. Which side it aborts is the database's
choice, and an end-to-end test cannot steer two requests into that window
reliably, so the outcome is pinned where the abort is received: the erasure
retries until it completes, and a write that loses is answered as a conflict.
On SQLite the writes of one process are queued on a single connection, so the
same meeting is a wait there rather than an abort.

The next four are about a store that refuses or half-answers a call. The
end-to-end suite can make the local filesystem refuse a delete
(`API-ACCOUNT-DELETE-052`) but not an object store, so the store's side of the
same guarantee is pinned with a fault-injected adapter.

The rest are the edges of the owed-delete ledger ([DEC-1307](../../decisions.md)):
a writer that dies between sending its bytes and recording them, a write whose
answer is lost, a write whose claim a delete or an erasure removed while its
bytes were on their way, a replace whose row an erasure removed between its
bytes and its row step ([DEC-1322](../../decisions.md)), a replace whose key another writer creates while a delete removes its row ([DEC-1413](../../decisions.md)), a retry that meets an upload in flight, a debt owed
again while a retry clears it. The store identity a debt carries is a pure
function of the configuration, pinned by its own unit test. Each is a window of a few milliseconds, or a crash, that no
end-to-end fixture can hold open; the unit tests place the second party exactly
inside it. The re-upload under another letter case is a property of the host's
file system (a disk that folds case), which the CI runners do not share, so it
is pinned with a store that declares it folds case.

| Proof                                                            | Criterion                                                                                                                                                                                          | Status |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `src/infrastructure/database/account-purge.test.ts`              | Erasure deletes the stored bytes of exactly the catalog rows it deleted, including a file the erased person uploaded while the erasure was running                                                 | ✅     |
| `src/infrastructure/database/account-purge.test.ts`              | An erasure whose transaction the database aborts on a lock conflict with a write of the person being erased runs again and completes: her account is gone and the outcome is `Erased`              | ✅     |
| `src/presentation/api/runtime/error-sanitizer.test.ts`           | A write the database aborts because it lost a lock conflict — a deadlock or a serialization failure — is refused with `409 Conflict`, never answered as a `500`                                    | ✅     |
| `src/infrastructure/storage/owed-deletes.test.ts`                | A byte delete the store refuses after its catalog row was removed stays owed, and the next retry deletes the bytes and clears it; a delete that finds nothing there clears it too                  | ✅     |
| `src/infrastructure/storage/owed-deletes.test.ts`                | A retry that fails again keeps the delete owed, however many times it fails; only a delete the store confirms clears it                                                                            | ✅     |
| `src/infrastructure/database/account-purge.test.ts`              | An erasure whose object delete fails once ends, after the next sweep, with no surviving bytes; its log lines give a count, never a storage key or a file name                                      | ✅     |
| `src/infrastructure/storage/replacing-write.test.ts`             | A write whose outcome the store did not confirm, and whose catalog claim is withdrawn, leaves its key owed, so bytes that did land are deleted rather than left without a row                      | ✅     |
| `src/infrastructure/storage/owed-deletes.test.ts`                | A retry that meets an upload in flight at an owed key keeps the bytes and the debt until the upload settles (its row then owns the bytes) or is withdrawn (the bytes are then deleted)             | ✅     |
| `src/infrastructure/storage/owed-deletes.test.ts`                | On a store that folds letter case, a file re-uploaded under another spelling of an owed key keeps its bytes, and the debt clears                                                                   | ✅     |
| `src/infrastructure/storage/create-only-write.test.ts`           | A create-only write whose answer is lost after its bytes were sent owes its key; one that fails before sending, or that the store answers as taken, owes nothing                                   | ✅     |
| `src/infrastructure/storage/replacing-write.test.ts`             | A claim whose writer died after recording that its bytes were sent owes its key when it is released as stale; one that never recorded it is released owing nothing                                 | ✅     |
| `src/infrastructure/storage/owed-deletes.test.ts`                | A debt owed again while a retry is clearing it stays owed: a clear removes an entry only while it holds the token the clearing attempt read                                                        | ✅     |
| `src/infrastructure/storage/owed-deletes.test.ts`                | A retry on one store leaves the debts owed on another store untouched, and counts them in a log line that names that store and never a key                                                         | ✅     |
| `src/infrastructure/storage/create-only-write.test.ts`           | Bytes sent once the write's claim was taken away by a delete or an erasure owe their key, so they never stay at rest with nothing owing them                                                       | ✅     |
| `src/infrastructure/storage/owed-deletes.test.ts`                | Removing a settled row owes its bytes; removing a claim owes them only once the claim recorded its send, so a claim that sent nothing never leads to a delete                                      | ✅     |
| `src/infrastructure/storage/create-only-write.test.ts`           | On a local disk, a write that lost its claim removes only the empty file it created itself, never a file a newer writer moved onto the key                                                         | ✅     |
| `src/infrastructure/storage/store-identity.test.ts`              | Every spelling of one local directory (relative, trailing slash, through a link) names one store; an object store is its endpoint's host and bucket, never a credential                            | ✅     |
| `src/infrastructure/storage/store-identity.test.ts`              | A row of a provider other than the configured one is owed on an unknown location that no configured store matches, so no other store clears it                                                     | ✅     |
| `src/infrastructure/storage/replacing-write.test.ts`             | A file replaced while an erasure removes its row, in every order of the erasure's byte delete and the replace's bytes, owes its key, and the next retry leaves nothing of it at rest               | ✅     |
| `src/infrastructure/storage/replacing-write.test.ts`             | A replace whose row is gone once its bytes are written never re-creates that row, not even for a writer who is not the person erased, and never turns a claim into a stored file                   | ✅     |
| `src/infrastructure/storage/replacing-write.test.ts`             | A replace whose row is gone is refused as a conflict that names neither the key nor the file, and nothing it logs names them                                                                       | ✅     |
| `src/infrastructure/storage/replacing-write-hold.test.ts`        | A replace whose row a delete removed never overwrites a file another writer created at the same key meanwhile, in another bucket or in the same one                                                | ✅     |
| `src/infrastructure/storage/replacing-write-hold.test.ts`        | After a replace races a delete and a create of its key, the row at the key describes the bytes at the key, and at most one of the two writers is told it succeeded                                 | ✅     |
| `src/infrastructure/storage/replacing-write-hold.test.ts`        | A person replacing her own file while she is erased and another writer takes the key leaves none of her bytes at rest once the sweep has run                                                       | ✅     |
| `src/infrastructure/storage/replacing-write-hold.test.ts`        | A replace in flight never delays a delete or an erasure, and once it has answered, success or conflict, its key is free for the next create                                                        | ✅     |
| `src/infrastructure/database/sqlite-to-postgres-copy.pg.test.ts` | A SQLite backup restored into PostgreSQL keeps the replace holds that had sent their bytes, unchanged, and drops the others; the first sweep then owes each kept key unless a settled row holds it | ✅     |
| `src/infrastructure/storage/moved-store.test.ts`                 | A replace that fails after sending into a folder moved with its files never makes the next sweep delete the live file, and the moved folder keeps the identity its files were recorded under       | ✅     |
| `src/infrastructure/storage/moved-store.test.ts`                 | A replace of a key whose leftover copy the owed-delete guard is removing, run entirely inside the guard's byte delete, is refused before it sends, and the file on its own store is intact         | ✅     |
| `src/infrastructure/storage/moved-store.test.ts`                 | An owed-delete guard run entirely inside a replace's byte write of that key backs off, and the replace's bytes stay where it wrote them                                                            | ✅     |

### Implementation References

- **API-ACCOUNT-DELETE-023 — `system.activity_logs` → delete, not shed.** Its
  `changes` JSONB holds before/after snapshots of the record's fields, and
  `user_id` is the _subject_ of the row, not an attribute of it. The durable
  trail is `audit_log`, which is deliberately retained; this table is the
  change feed.
- **API-ACCOUNT-DELETE-024 — `auth.oauth_access_token` is a credential.** The
  sweep deletes her rows before the user row, whether or not a refresh token was
  issued with them.
- **API-ACCOUNT-DELETE-047 — a list of people has no foreign key (DEC-579).**
  A `user` field with `allowMultiple: true` is a list column (`text[]` on
  PostgreSQL, JSON text on SQLite), so the `ON DELETE SET NULL` that empties a
  one-person field (`-036`) does not apply to it. Erasure edits every list naming
  the subject inside its own transaction: her id is removed, the others keep
  their order, and a list that named only her names no one.
- **The erasure race — keys from the rows the transaction deleted (DEC-305).**
  The sweep takes its object keys from `DELETE … RETURNING key` inside the
  transaction, and the post-commit byte deletion uses exactly those, so a file
  she uploads while the erasure runs goes with the rest. A unit test inserts a
  catalog row for the subject at that point.
- **API-ACCOUNT-DELETE-026 — `system.ai_tool_calls`.** `caller_id` is a bare
  column holding the user id under `caller_type = 'user'` and a token tag
  otherwise. The predicate is compound and scoped to `caller_type = 'user'`, so a
  token tag colliding with a user id is never swept.
- **API-ACCOUNT-DELETE-027 — `system.links.created_by` → shed.** A published
  short URL is live third-party traffic: the column is emptied and the redirect
  keeps working. The test asserts both halves.
- **API-ACCOUNT-DELETE-029 — authorship is a field TYPE, not a column name.** A
  `created-by`-typed field may carry any column name. Erasure and export both
  resolve it from the declared field type
  (`src/domain/models/app/tables/authorship-fields.ts`), which is why this
  criterion asserts export _and_ erasure in one test.
- **API-ACCOUNT-DELETE-030 — retention has an executor.**
  `purgeExpiredActivityLogs` runs daily at 03:15 UTC, armed by
  `registerActivityLogRetentionScheduler`, and takes its cutoff from the same
  pure `activityLogRetentionCutoff` the read filter uses, so the boundary that
  hides and the boundary that deletes are one.

- **API-ACCOUNT-DELETE-035 … -040 — records other people wrote, and runs
  (DEC-259).** A `user` field naming the subject is emptied by its
  `ON DELETE SET NULL`, the `updated-by` / `deleted-by` stamps by the authorship
  sweep, the grants by the grant sweep, and what the config deletes with her
  records goes with them. Each automation run records, ids only, the records it
  read — `system.automation_run_refs`, written by the shared step-read classifier
  for a record trigger's captured record, a record step's records, an agent's
  tool calls (the exact records, `'*'` only when they cannot be told) and a
  script's calls — capped at 1 000 refs per run, past which the run counts as
  reading its whole tables. Erasure scrubs, in its own transaction and with
  dialect-neutral SQL, every run with a ref to a record it deletes or empties a
  field of: trigger data, step inputs, outputs, errors and logs, and the run's
  error are nulled; steps, statuses and timings stay; `values_erased_at` is set
  (the run detail's `valuesErasedAt`; the console reads « values erased on
  <date> »); the run's `_admin_search_index` row is deleted. A run recorded
  before the refs existed is scrubbed once, at the first boot of the upgrade.
  Outside-sourced values — a webhook's body, an anonymous form's answers — name
  nobody the engine can match and are not scrubbed.
- **API-ACCOUNT-DELETE-085 … -089 — the runs a person started
  ([DEC-2054](../../decisions.md)).** A run started by a signed-in person keeps
  who she is in its trigger data (`requester`, read as `{{trigger.user}}`). The
  sweep selects such a run by that starter and scrubs it like a run that read
  one of her records (`account-purge-runs.ts`); the reference to her account
  that every run carries (`triggered_by_user_id`) does not select one, because
  a replay carries the account of whoever asked for it. `-088` follows the runs
  it fed, and `-089` holds the selection to what the run itself keeps, so a run
  recorded before this rule is reached too.
- **API-ACCOUNT-DELETE-090 … -097 — the runs that name a person who did not
  start them ([DEC-2059](../../decisions.md)).** A trigger names a person by her
  account id in a comment's author and mentions, in an account event, and in the
  person fields and stamps of a record before and after the change. A run keeps
  those ids beside the records it read, and erasure scrubs by them. The run
  sweep then empties any run whose ids include an account whose erasure is in
  the audit log and that no account holds today: `-094` and `-095` cover runs
  left by an earlier erasure, and `-096` the ids that must never select one.
  `-097` is the one case found by address: a thread's participants are listed by
  address alone, so only that address is taken out and the run is kept. A
  signer's runs are in
  [evidence-retention.md](../signatures/evidence-retention.md)
  (`APP-SIGNATURES-RETENTION-015`).
- **API-ACCOUNT-DELETE-098 — who decided an agent's call, in the activity
  ([DEC-2083](../../decisions.md)).** The `entries` of `GET /api/activity` live in
  the memory of each server, where the erasure's transaction reaches nothing. An
  entry therefore keeps the account id of who decided, and her name and address
  are read from the account with the activity. On PostgreSQL the spec also takes
  decisions on a second server, which does not run the erasure, so clearing one
  server's memory does not satisfy it. A call that still waits when its asker is
  erased is `APP-AI-AGENT-APPROVAL-041`.
- **The field inventory** — every column that can point at an account, and
  what erasure does to it: `user` (single, or `allowMultiple: true`, which
  holds a list) → emptied;
  `created-by` → the record is hers and is deleted, with what the config
  deletes with it (`onDelete: 'cascade'`); `updated-by` and `deleted-by` →
  emptied, live or trashed; `system.user_access.user_id` → her grant deleted;
  `system.user_access.created_by` → emptied, the grant stands; lookups,
  rollups and formulas over any of these → recomputed, so they follow. Text a
  person typed (a name in a single-line-text field, an id pasted into JSON)
  names nobody the engine can match and is not reached.
- **Census**: `src/infrastructure/database/account-purge-coverage.ts`
- **Coverage guard**: `src/infrastructure/database/account-purge-coverage.test.ts`
- **Sweep**: `src/infrastructure/database/account-purge.ts` (`purgeAccount`)
- **Authorship resolution**: `src/domain/models/app/tables/authorship-fields.ts`
- **Retention executor**: `src/infrastructure/database/activity-log-retention.ts`
- **Retention scheduler**: `src/infrastructure/scheduling/register-activity-log-retention.ts`

---

## Regression Tests

| Spec ID                                      | Workflow                                                                                                                                                                                    | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-ACCOUNT-DELETE-CENSUS-REGRESSION`       | Subject accumulates a footprint across every surface the census names; purge sweeps or sheds each one per its verdict, and scrubs the run that captured her note                            | `[ ]`  |
| `API-ACCOUNT-DELETE-REFERENCES-REGRESSION`   | Records somebody else wrote name the subject in every field kind that can; purge empties each, removes what the config deletes with her records, and scrubs every run that read any of them | `[ ]`  |
| `API-ACCOUNT-DELETE-REFERENCES-REGRESSION-2` | Shifts somebody else filed list the subject among their crew; purge takes her out of every list and leaves the rest                                                                         | `[ ]`  |
| `API-ACCOUNT-DELETE-PENDING-REGRESSION`      | Shifts are crewed with a person while her erasure runs; no list keeps her, on either engine (048, a step of the late-writes regression)                                                     | `[ ]`  |
| `API-ACCOUNT-DELETE-029`                     | Custom-named authorship field: author records, export, purge, verify both halves resolved it by type                                                                                        | `[x]`  |
| `API-ACCOUNT-DELETE-030`                     | Age an activity row past the window, run the retention sweep, verify the row is deleted and a recent one survives                                                                           | `[x]`  |

---

## Coverage Summary

| User Story                  | Title            | Spec Count               | Status  |
| --------------------------- | ---------------- | ------------------------ | ------- |
| US-ACCOUNT-ERASURE-COVERAGE | Erasure Coverage | 49 @spec + 1 @regression | Covered |
| **Total**                   |                  | **50 tests**             |         |
