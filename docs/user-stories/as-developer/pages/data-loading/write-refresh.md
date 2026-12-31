# Write Refresh

> **Feature Area**: Pages - Data Loading
> **Schema**: `src/domain/models/api/write-receipt.ts` (the mutation id, the write receipt, the read set and the generation floor), `src/domain/models/api/realtime/realtime.ts` (the `mutationId` of `change` and `resync` events)
> **API Routes**: every write under `/api/tables/`, `POST /api/forms/:name/submissions` (and its edit), `/api/automations/:name/webhook`, `POST /api/automations/:name/trigger`, `POST /api/automations/:name/form-action`, the function endpoints under `/fn/`
> **E2E Specs**: `specs/pages/data-loading/write-refresh.spec.ts`
> **Decision**: DEC-1665 and its amendment 2 (`gone`); ADR-068 (the write-refresh contract)
> **Status**: `[x]` Complete

## Overview

A page shows a table in several places at once: a grid, a count beside it, a chart, a badge in the sidebar. When someone saves a record, every one of them should show the new state, at once, without the page reloading and without the app's author listing what to refresh. The engine knows what each element reads. What a write changed has to be said by the server: a save may start an automation that writes three other tables, and a webhook's run may write anything.

This file holds the server's half of that contract: every write answer says which tables and which rows it changed, and every change event of that write can be recognised by the tab that made it. The browser's half (one entry point that refreshes every concerned element) and the forms' half (forms and actions that refresh in place) are stories of their own, listed below.

### What others do

- **Supabase** sends row events to every subscriber of a table; a client that wrote a row receives its own change back and has to recognise it by comparing values. Nothing in the write answer says what else changed.
- **Firebase (Firestore)** marks a snapshot with `hasPendingWrites` while the local write is unconfirmed, so a listener can tell its own change from someone else's; the server tells the client nothing about other documents a write affected.
- **Hasura** and **PostgREST** answer a mutation with the rows it returned and nothing about triggers that wrote other tables.
- **Linear** and **Replicache** tag each mutation with a client id and number, and the server's pushes carry them back, so a client drops its own echo. This story takes that tag, as a correlation token only.

## US-PAGES-DATA-LOADING-WRITE-REFRESH: A write answer says what it changed, and the writer recognises her own change

**As a** developer whose pages show the same data in several elements, and whose writes start automations,
**I want to** have every write answer name the tables and rows it changed, and every change event of my write carry a token my tab chose,
**so that** the page can refresh exactly the elements a write concerns, recognise its own changes among everyone's, and never needs a reload or a refresh list in my config.

### How It Works

**The mutation id.** A page sends, with each write, a token of its own choosing in the `X-Sovrium-Mutation-Id` header: 1 to 64 characters, each a letter, a digit, `-` or `_`. It is accepted by every write under `/api/tables/`, by a form submission and its edit, by a webhook, a manual trigger, a page button's action, and a function endpoint. A header that is present but empty, too long or holding any other character is refused with `400` before anything else, and nothing is written. The token is never a permission and never makes a write happen once: a caller sending someone else's token is answered as without it, and the same token sent twice writes twice.

**The receipt.** The answer of a write carries `X-Sovrium-Wrote`, a small JSON object:

```json
{ "tables": [{ "table": "orders", "generation": 12, "ids": ["41"] }] }
```

It lists each table the request wrote, by its own write or through an automation run it started and that ended before the answer, sorted by name; for each table, the ids of the records written. A run still going when the answer leaves (a webhook that answers `202`, a run waiting on a delay or an approval) adds `"pending": true`, and its later writes reach the page as change events carrying the mutation id. Past 100 ids, every table is listed without ids, which means "read this table again"; past 4 KB, tables are dropped from the end and `"incomplete": true` says to read everything again. When a write takes rows out of what the caller may read (an edit that hands a record to someone else, under a rule showing her only her own), their table also lists them under `gone`, so her page removes them at once; the write is still answered `200`, since it was saved. A refused write (a `400`, a `404`) carries no receipt. Any other answer that is not a success (a run that failed after one of its steps wrote) carries one only when it names a write the caller may see: an empty receipt on a failure would tell her that something she cannot see was written.

**What the receipt never tells.** A table the caller may not read is left out, name and all. Within a table she may read, a record she may read before or after the write gives its id; one she may read neither before nor after gives nothing; and a table none of whose written records she may read is left out entirely. This is the rule live updates already follow, so a receipt never tells a caller that a record she cannot see exists. The caller is the session the request carries, whatever the entry point's own sign-in rule: a member calling a public webhook gets her own receipt. A visitor who is not signed in (a public form, a webhook called by a machine) gets the receipt judged as the records API answers her: a table is named only when her list of it would show rows, so a table open to everyone whose every field is hidden from her, which answers her as a missing table, is left out too.

**The write generation.** Each table has a counter bumped after every write to it, before the answer leaves. The receipt carries each table's counter after the write, and a later read may send it back in `X-Sovrium-Min-Generation` to ask for an answer at least that fresh. A malformed header is ignored rather than refused.

**The writer's own events.** The `change` and `resync` events that a write causes carry its `mutationId` on the connections opened with the session that made the write, and on no other connection: the same person on another device, or another reader of the table, receives the same change without it. A run carries the mutation id of the request that started it, also when it answered `202` or resumed later. The id and the generation floor are never part of the request headers a run keeps: a run's trigger data, its templates, the runs API, the console and a webhook's duplicate check never see them.

**What a system source read.** A webhook, manual trigger, page button or function endpoint whose run read the app's tables answers `X-Sovrium-Read-Set`, `{ "tables": [{ "table": "deals", "generation": 7 }] }`: the tables its run read that the caller may read. A page that binds such an answer knows which writes concern it. When the run read only tables the caller may not read, the header is absent, never an empty list.

**Writes from another process.** `sovrium seed` and `sovrium import --apply` write the same database as a running server, from a process of their own. On PostgreSQL each of their commits tells the server which tables it wrote, and a closing notice names every table the command wrote (every table, when it failed or was stopped by `Ctrl+C` or `SIGTERM`); the server moves those tables' generations within one second of the command's exit, and a table the command did not write keeps its generation. Stopped by `SIGINT` or `SIGTERM`, the command finishes the table it is writing, writes no other, prints no success line and exits `130` or `143`. On SQLite the server sees another process's commit on its next read. With answers kept between writes, a read starting after the command has finished (one second after, on PostgreSQL) is answered from the database and shows what the command wrote.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                               | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-WRITE-RECEIPT-001        | Creating, updating and deleting a record each answer a receipt naming the table, its generation and the record's id, and a write refused for its body carries no receipt                                                                                | ✅     |
| API-TABLES-WRITE-RECEIPT-002        | A batch of 100 created records lists their 100 ids, and a batch of 101 lists its table with no ids                                                                                                                                                      | ✅     |
| API-TABLES-WRITE-RECEIPT-003        | Each write to a table answers a higher generation for it than the write before, and a read sending a generation floor, met, unmet or malformed, answers exactly what it answers without one                                                             | ✅     |
| API-TABLES-WRITE-RECEIPT-004        | A webhook whose run writes two tables answers a receipt naming both, each with the ids its run wrote                                                                                                                                                    | ✅     |
| API-TABLES-WRITE-RECEIPT-005        | A member calling that webhook gets a receipt that leaves out, name and all, the table she may not read, while an admin's receipt names both                                                                                                             | ✅     |
| API-TABLES-WRITE-RECEIPT-006        | A run writing a record the caller may read and one she may not lists only the first's id, and a run writing only records she may not read leaves their table out                                                                                        | ✅     |
| API-TABLES-WRITE-RECEIPT-007        | A visitor's form submission answers a receipt naming the table when visitors may read it, and an empty receipt when they may not                                                                                                                        | ✅     |
| API-TABLES-WRITE-RECEIPT-008        | The change event of a write carries its mutation id on the connection of the writer's session, and the same change reaches the writer's other device and another member without it                                                                      | ✅     |
| API-TABLES-WRITE-RECEIPT-009        | A webhook that answers before its run ends answers a pending receipt, and the change events of its run carry the mutation id to the writer's session only                                                                                               | ✅     |
| API-TABLES-WRITE-RECEIPT-010        | A mutation id longer than 64 characters or holding a character other than a letter, a digit, a hyphen or an underscore is refused 400 by a record write, a batch, a webhook, a manual trigger, a page button and a form submission, which write nothing | ✅     |
| API-TABLES-WRITE-RECEIPT-011        | A mutation id is never a permission nor a one-time token: a member sending an admin's id is refused as without it, and the same id sent twice writes twice                                                                                              | ✅     |
| API-TABLES-WRITE-RECEIPT-012        | A webhook whose run reads two tables answers a read set naming both for an admin, and only the one a member may read for her                                                                                                                            | ✅     |
| API-TABLES-WRITE-RECEIPT-013        | The app's API reference documents the mutation id on the record writes and the webhook, and the receipt on their answers                                                                                                                                | ✅     |
| API-TABLES-WRITE-RECEIPT-014        | A visitor's form submission to a table open to everyone but showing her no field answers a receipt naming no table                                                                                                                                      | ✅     |
| API-TABLES-WRITE-RECEIPT-015        | A webhook run started with a mutation id and a read floor keeps neither among the request headers the runs API shows                                                                                                                                    | ✅     |
| API-TABLES-WRITE-RECEIPT-016        | A webhook whose run reads only a table the caller may not read answers with no read set at all, while an admin's answer names it                                                                                                                        | ✅     |
| API-TABLES-WRITE-RECEIPT-017        | A run that fails after writing only a table the caller may not read answers its failure with no receipt, while an admin's failed answer names the table                                                                                                 | ✅     |
| API-TABLES-WRITE-RECEIPT-018        | An update that takes a row out of its writer's read rule names that row as gone in her receipt, while an update she can still read names nothing gone                                                                                                   | ✅     |
| API-TABLES-WRITE-RECEIPT-019        | On PostgreSQL, the read set's generation of a table sovrium seed wrote beside a running server is higher within one second of the command's exit, and a table it did not write keeps its generation                                                     | ✅     |
| API-TABLES-WRITE-RECEIPT-020        | On PostgreSQL, sovrium seed stopped by SIGTERM after its first table exits 143 with no success line and writes no later table, and the read set's generation of the table it wrote is higher within one second                                          | ✅     |
| API-TABLES-WRITE-RECEIPT-021        | A table's figure answered from memory before sovrium seed is read from the database after it and counts the seeded rows, at once on SQLite and from one second after the command's exit on PostgreSQL                                                   | ✅     |
| API-TABLES-WRITE-RECEIPT-022        | On PostgreSQL, the read set's generation of a table an automation run from the shell wrote beside a running server is higher within one second of the command's exit, and a table it did not write keeps its generation                                 | ✅     |
| API-TABLES-WRITE-RECEIPT-023        | Banning a person, restoring her access and changing her role each answer a receipt that names no table and says it is incomplete, and a malformed mutation id is refused 400                                                                            | ✅     |
| API-TABLES-WRITE-RECEIPT-024        | A person changing her own account answers a receipt that names no table and says it is incomplete                                                                                                                                                       | ✅     |
| API-TABLES-WRITE-RECEIPT-025        | Storing a file in a bucket answers a receipt that names no table                                                                                                                                                                                        | ✅     |
| API-TABLES-WRITE-RECEIPT-026        | Pausing and resuming an automation, creating a short link and switching it off each answer a receipt that names no table, and a malformed mutation id is refused 400                                                                                    | ✅     |
| API-TABLES-WRITE-RECEIPT-027        | A person storing her own picture answers a receipt that names no table and says it is incomplete                                                                                                                                                        | ✅     |
| API-TABLES-WRITE-RECEIPT-028        | Accepting a waiting run answers a receipt naming the record the resumed run wrote and not pending, turning one down answers a receipt that names no table, and a malformed mutation id is refused 400                                                   | ✅     |
| API-TABLES-WRITE-RECEIPT-REGRESSION | A day at an order desk: every write tells the page what it changed, judged for each caller, and only the writer's session recognises its own changes                                                                                                    | ✅     |

### Unit contracts (E2E cannot reach them)

- **The wire contract** (`src/domain/models/api/write-receipt.test.ts`): the mutation id accepts 1 to 64 letters, digits, `-` and `_` and refuses the rest; the receipt, read set and floor decode from their JSON header values and refuse a negative or fractional generation and an empty table name, while a key they do not know is ignored so an older page keeps reading a newer server; the 100-id and 4,096-byte bounds are exported constants.
- **The event contract** (`src/domain/models/api/realtime/realtime.test.ts`): a `change` and a `resync` event decode with and without a `mutationId`, and refuse a malformed one.
- **The order at commit**: the generation is bumped after the commit and before the answer and the change event; a unit test of the write path observes the three in that order (it cannot be seen from outside a single process).
- **A run resumed after a delay or an approval** still marks its events with the mutation id it was started with (a run-row round trip on both engines).
- **The size fit**: a receipt past 100 ids loses every `ids`; one past 4,096 bytes after that drops entries from the end and sets `incomplete`; the emitted header is always within 4,096 bytes and decodes.

### Implementation References

- **Wire contract**: `src/domain/models/api/write-receipt.ts`; the event field in `src/domain/models/api/realtime/realtime.ts`
- **Decision**: DEC-1665; ADR-068 D1 to D3, with the refinement DEC-1665 records; writes from another process: DEC-1676 point 5 and its amendments, ADR-070 D11
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`
- **Server**: `src/presentation/api/middleware/mutation-id.ts` (header check and write context), `presentation/api/runtime/write-receipt-headers.ts` (emitter), `application/ports/services/write-context.ts`; the record routes (`src/presentation/api/tables/record-routes.ts`, `batch-routes.ts`), the form submission routes (`src/presentation/api/forms/`), the automation entry points (`src/presentation/api/automations/routes.ts`, `webhook-dispatch.ts`, `function-endpoint-routes.ts`); the change publisher `src/infrastructure/realtime/record-change-publisher.ts`
- **Run row**: one nullable column for the mutation id, by an appended migration on both engines
- **E2E Spec**: `specs/pages/data-loading/write-refresh.spec.ts`

## The browser's half and the forms' half

They are stories of their own, one file each under `write-refresh/` (DEC-1667):

- the browser's half: [row lists](./write-refresh/row-lists.md), [derived figures](./write-refresh/derived-figures.md), [refused writes](./write-refresh/refused-writes.md)
- the forms' half: [record forms](./write-refresh/record-forms.md), [actions and reload](./write-refresh/actions-and-reload.md), [automation presses](./write-refresh/automation-presses.md), [bulk changes, imports and uploads](./write-refresh/bulk-imports-and-uploads.md)

### Writes outside the tables (DEC-1667 amendments 4 and 5)

The engine's write routes that are not under `/api/tables/` are part of the contract: the user directory and a person's own account answer a receipt that names no table and is marked `incomplete` (a person shows on any table, so every element of the page reads again); a bucket write, an automation's pause or resume and a short link name no table; a decision on an approval names what the run it resumed wrote before the answer left, and is never pending. One criterion holds each door the contract is mounted on (023 to 028); the route classifier's unit test (`write-receipt-headers.test.ts`) holds every other family riding those doors (design-system shares, access requests, invite links, function endpoints). What the reader sees is held by [actions and reload](./write-refresh/actions-and-reload.md) (008 to 013).

---

## Coverage Summary

| User Story                          | Title                                                                         | Spec Count            | Status   |
| ----------------------------------- | ----------------------------------------------------------------------------- | --------------------- | -------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH | A write answer says what it changed, and the writer recognises her own change | 28                    | Complete |
| **Total**                           |                                                                               | **28 + 1 regression** |          |
