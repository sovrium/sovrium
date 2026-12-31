# Writes Under Way During an Erasure

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/infrastructure/database/table-queries/mutation-helpers/` (record writes), `src/infrastructure/database/repositories/forms/` (submissions)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `POST /api/account/delete`, and every route that writes a record or takes a form's answers
> **E2E Specs**: `specs/account/late-writes.spec.ts`
> **Decisions**: DEC-2099 (points 1 to 6)
> **Story**: [account-deletion.md](./account-deletion.md) — the erasure itself; [erasure-coverage.md](./erasure-coverage.md) — what it reaches, table by table

---

## US-ACCOUNT-LATE-WRITES: Writes Under Way During an Erasure

**As a** developer,
**I want to** have a write still under way when its author's account is erased kept out of the database,
**so that** the answer "erased" stays true, whatever that person was doing at that moment.

### Overview

An erasure removes what a person stored, then her account. A write she sent just before can still be on its way: a large file being uploaded, an agent that has not answered. Such a write is refused with one answer, `401` and "This account no longer exists. Nothing was saved.", and its files are taken back.

The account is confirmed as the first statement of the write's own transaction, and held until it ends. An erasure that comes first makes the write fail; one that comes second waits for the write and removes what it stored. The cost is one statement per transaction, whatever the number of records.

### Who is confirmed

| Who writes                                                                          | Account confirmed | Goes on writing                  |
| ----------------------------------------------------------------------------------- | ----------------- | -------------------------------- |
| A signed-in person, in the app, a spreadsheet or a form                             | Hers              | While her account exists         |
| An API key, or an AI client                                                         | Its owner's       | While that account exists        |
| An agent answering a person                                                         | That person's     | While that account exists        |
| An agent working on its own                                                         | The agent's own   | Yes                              |
| A run a person started, or a step running as her                                    | Hers              | While her account exists         |
| A person banned, or whose erasure is only scheduled                                 | Hers              | As far as she could write before |
| A run nobody started: a schedule, a webhook, a record event                         | None              | Yes                              |
| A signed-out visitor, in a form, a public table, a booking or an edit link          | None              | Yes                              |
| Anyone, in an app with no sign-in, the console opened on it by the desktop included | None              | Yes                              |
| The engine itself: a date that moves, a translation, a signature request, a seed    | None              | Yes                              |

### What keeps who did something

| Where                                                                                                                        | What holds a late write                          |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| A record's created-by, updated-by and deleted-by                                                                             | The confirmation, inside the write's transaction |
| The entry of a form's submission, a signed-in draft of its answers                                                           | The confirmation, inside the write's transaction |
| The record's history, a comment, a stored file, a run's starter, a share, an approval                                        | A foreign key to the account                     |
| An agent's conversation, its facts, a person's favourites, drafts of a view, sessions                                        | A foreign key to the account                     |
| The log of AI activity, AI tool calls, short links, design shares, access grants, read marks on comments, webhook deliveries | The row is written only while the account exists |

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                          | Status |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-ACCOUNT-DELETE-099 | A write under way when its author is erased is refused with one answer: a form filling a table, a form that fills none, a record sent with a file. Nothing in the database names her afterwards, a question she was asking an agent included, nor is her file kept | ✅     |
| API-ACCOUNT-DELETE-100 | On PostgreSQL, a write sent while its author is being erased waits for the erasure and is then refused, on every road that writes a record or keeps an answer                                                                                                      | ✅     |
| API-ACCOUNT-DELETE-101 | On PostgreSQL, an erasure started while its owner is writing waits for the write, answers once it is over, and leaves nothing of what was written                                                                                                                  | ✅     |
| API-ACCOUNT-DELETE-102 | A writer with no account goes on writing, as does a person whose erasure is only scheduled, while a run of an erased person writes nothing more                                                                                                                    | ✅     |
| API-ACCOUNT-DELETE-111 | A webhook delivery naming a person goes with her account, one written while the account is erased included, and stays when only her address changes, on both databases                                                                                             | ✅     |
| API-ACCOUNT-DELETE-112 | A webhook delivery being sent while the person it names is erased leaves nothing in the delivery log once it is over, while a delivery naming someone else is logged, on both databases                                                                            | ✅     |
| API-ACCOUNT-DELETE-048 | A `user` field holding several people never keeps an erased person, even when a write naming her and her erasure run at the same time: each write is filed or refused, and no stored list holds her id afterwards                                                  | ✅     |

### Implementation References

- **The confirmation**: `src/infrastructure/database/account-hold.ts` (`holdAuthor`)
- **The submissions list**: `src/infrastructure/database/repositories/forms/form-submission-repository-live.ts`
- **The erasure**: `src/infrastructure/database/account-purge.ts`
- **The census**: `src/infrastructure/database/account-purge-coverage.ts` and its test

### Implementation Notes

- **API-ACCOUNT-DELETE-048 — a list written while its person is erased (DEC-587).**
  [Erasure Coverage](./erasure-coverage.md) (`-047`) covers a list that already
  names the subject when erasure runs. A write naming her can also arrive while it
  runs: the write confirms the accounts it names in the same transaction that
  stores the list, holding them so an erasure cannot remove one in between (on
  PostgreSQL a key-share lock on the named accounts, as a one-person foreign key
  takes; on SQLite the check runs inside the write transaction, which serialises
  with the erasure's). An early check refuses an unknown account with `400` before
  any work. The spec erases a fresh person in each of four rounds while ten writes
  naming her are in flight, a few milliseconds apart on PostgreSQL to straddle the
  erasure, then asserts no stored list holds an erased id. A repository test pins
  the same rule below the API.
- **Staging.** `-099` begins each write, erases the account, then lets the write finish: a form half sent, a file held on its way to the object store, a model that has not answered. Nothing is awaited by chance, and both databases run it.
- **One database only for `-100` and `-101`.** They stop a statement inside the erasure's or the write's transaction and prove, from the database's own list of blocked sessions, that the other one waits. SQLite admits one write at a time, so there the second transaction starts once the first has ended, and the two orders are those of `-099` and of an ordinary erasure.
- **A read of the whole database.** `-099` reads every column of every table for the erased accounts. The entry the erasure itself leaves in the audit trail names the account on purpose, and is left out.

---

## Regression Tests

| Spec ID                              | Workflow                                                             | Status |
| ------------------------------------ | -------------------------------------------------------------------- | ------ |
| `API-ACCOUNT-LATE-WRITES-REGRESSION` | An erased person writes nothing more, and every other writer goes on | `[x]`  |

---

## Coverage Summary

| User Story             | Title                              | Spec Count              | Status  |
| ---------------------- | ---------------------------------- | ----------------------- | ------- |
| US-ACCOUNT-LATE-WRITES | Writes Under Way During an Erasure | 7 @spec + 1 @regression | Covered |
