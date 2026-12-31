# Batch Operations

> **Feature Area**: Records API
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `POST /api/tables/:tableId/records/batch`, `PATCH /api/tables/:tableId/records/batch`, `DELETE /api/tables/:tableId/records/batch`, `POST /api/tables/:tableId/records/batch/restore`, `POST /api/tables/:tableId/records/upsert`

---

## US-RECORDS-API-BATCH-OPERATIONS-CREATE-UPDATE: Batch Create and Update Records

**As a** developer,
**I want to** create or update multiple records in a single API call,
**so that** I can efficiently import, synchronize, or modify bulk data.

### API Requests

```json
POST /api/tables/1/records/batch
{
  "records": [
    { "fields": { "email": "john@example.com", "name": "John" } },
    { "fields": { "email": "jane@example.com", "name": "Jane" } }
  ],
  "returnRecords": true
}
```

```json
PATCH /api/tables/1/records/batch
{
  "records": [
    { "id": 1, "fields": { "status": "active" } },
    { "id": 2, "fields": { "status": "inactive" } }
  ],
  "returnRecords": true
}
```

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                      | Status |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-BATCH-POST-001                     | Returns 201 with created count and records array                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-POST-002                     | Returns 201 with created count and no records array when returnRecords=false                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-POST-003                     | Returns 400 with rollback on validation error                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-BATCH-POST-004                     | Returns 401 when not authenticated                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-BATCH-POST-005                     | Returns 404 for member without create permission (S1 anti-enumeration)                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-POST-006                     | Returns 404 for viewer (S1 anti-enumeration)                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-POST-007                     | Returns 404 when creating with write-protected field (S1 anti-enumeration)                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-BATCH-POST-008                     | Returns 400 for readonly fields                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-POST-009                     | Filters protected fields from response                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-POST-010                     | Returns 201 with all fields for admin                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-BATCH-POST-011                     | Enforces combined permissions across records                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-POST-012                     | Returns 409 Conflict for duplicate unique field values                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-POST-013                     | Returns 413 when exceeding 1000 record limit                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-POST-014                     | On SQLite, a NOT NULL violation returns 400 revealing no database internals (S4)                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-001                    | Returns 200 with updated count and records array                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-002                    | Returns 200 with updated count and no records array when returnRecords=false                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-003                    | Returns 400 with rollback on validation error                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-004                    | Returns 401 when not authenticated                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-005                    | Returns 404 for member without update permission (S1 anti-enumeration)                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-006                    | Returns 404 for viewer (S1 anti-enumeration)                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-007                    | Returns 404 when updating write-protected field (S1 anti-enumeration)                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-008                    | Returns 400 for readonly fields                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-009                    | Filters protected fields from response                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-010                    | Returns 200 with all fields for admin                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-011                    | Enforces combined permissions across records                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-012                    | Updates only found records (partial success)                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-013                    | Excludes unreadable fields from response                                                                                                                                                                       | ✅     |
| API-RECORDS-BATCH-OPERATIONS-CREATE-UPDATE-REGRESSION | Developer completes full batch create and update workflows (combined regression)                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-POST-026                     | A non-JSON body returns the canonical 400 `Invalid JSON body` envelope, not a 500. The >1000 pre-guard reads the body before `validateRequest` can catch the parse error                                       | ✅     |
| API-TABLES-RECORDS-BATCH-POST-036                     | On every database engine, SQLite included, a batch create whose last record collides on a unique field answers 409 and stores none of the batch                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-021                    | On every database engine, SQLite included, a batch update whose last record collides on a unique field answers 409 and changes none of the records                                                             | ✅     |
| API-TABLES-RECORDS-BATCH-POST-037                     | On every database engine, SQLite included, a batch create of the maximum size (1000 records) whose last record collides answers 409 and stores none of its records                                             | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-023                    | On every database engine, a batch update of 100 records (the most one batch may carry) costs the same number of database statements as a batch of 10, at most 8 more than a batch of one and at most 20 in all | ✅     |
| API-TABLES-RECORDS-BATCH-POST-044                     | A batch create of 100 records into a table with a lookup and a formula answers each record with its computed values and costs the same number of database statements as a batch of 10, on both engines         | ✅     |

> **All-or-nothing on every engine.** The rollback rows above (`-POST-003`, `-POST-012`, `-PATCH-003`) run on PostgreSQL. `-POST-036`, `-PATCH-021` and `-POST-037` hold the same promise on both engines and fail late on purpose — the colliding record comes last, so earlier records have really been written when the failure arrives. `-POST-037` holds it at the size limit, where the transaction carries the most writes one request can make. On SQLite one connection is shared by every request, so making one batch atomic must not capture, refuse or roll back another request's write: that half is held by the unit tests of the connection gate (`src/infrastructure/database/transaction.test.ts`).

> **What a batch update costs (`-PATCH-023`).** A batch update is one set-based write, not one write per record. The bound (DEC-265): a full batch issues exactly what a batch of ten issues, at most 8 statements more than a batch of one, and at most 20 statements for the whole request, session and role reads included. The batch is all-or-nothing (`-PATCH-003`, `-PATCH-021`), a record the caller may not update is skipped (`-PATCH-012`), a validation error names the record it belongs to, and every changed row is logged and announced once the batch has committed. A batch update takes at most 100 records; a batch create takes 1,000.

> **Live subscriptions.** Every row a batch creates, updates, deletes or restores, and every row an upsert creates or matches, is announced to the table's subscribers one event per row — or as a single `resync` past 100 rows. Those criteria live with the subscription: [real-time-subscriptions.md — US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010](real-time-subscriptions.md) (`APP-REALTIME-073`–`-077`, `-081`, `-082`).

> **Webhooks and record automations (DEC-396).** A batch create, update, delete or restore fires the table's webhooks and record automations once per record, exactly as the single-record routes do; a restore fires the `restore` event. The criteria live with the webhooks: [table-webhooks.md — US-TABLES-TABLE-WEBHOOKS-007](../tables/table-webhooks.md) and, for durable delivery, US-TABLES-TABLE-WEBHOOKS-008.

### Implementation References

- Spec file: [`specs/records-api/batch-operations/batch-create-and-update-records.spec.ts`](../../../../specs/records-api/batch-operations/batch-create-and-update-records.spec.ts)
- Schema: [`src/domain/models/app/tables/`](../../../../src/domain/models/app/tables/)

---

## US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY: Batch Write Parity and Constraint Handling

**As a** developer importing or synchronizing data through the batch endpoints,
**I want to** get exactly the same stored value, the same record id and the same HTTP status I would have got had I written each record one at a time,
**so that** choosing the batch endpoint for speed is a performance decision and never a correctness one.

This story is the parity contract for the batch write paths. Its sibling
[US-RECORDS-API-BATCH-OPERATIONS-CREATE-UPDATE](#us-records-api-batch-operations-create-update-batch-create-and-update-records)
owns the base contract — status codes, permissions, rollback, response shape — exercised on a plain
table with scalar fields. This one owns the three seams where a batch path can diverge from the
single-record path, each specced under `eachDialect`:

1. **Array-valued fields** must round-trip as arrays through both batch create and batch update.
2. **View-backed tables** must accept a batch and hand back a usable record id.
3. **Unique violations** must answer `409 CONFLICT` on every write path, batched or not.

One rule rides on the third seam, on every write path, single or batched: the `409` is answered only
to a caller who may read the record that holds the value — the table, the record under its row-level
rule, and the unique field itself. Anyone else gets the `404` a write out of her reach gets, body for
body, and nothing is written (`BATCH-POST-038..040`, `BATCH-PATCH-024..025`). A `unique` value stays
unique across the whole table, records the caller cannot see included. The bulk-form update an HTML
page posts answers a refused change exactly as the
batch update does, and never its success or its `_redirect` (`BATCH-PATCH-026`). The rule reads a
`unique` rule spanning several fields the same way: the record holding the value is the one holding
every value of the set at once, and the conflict is answered when the caller reads it
(`BATCH-POST-041`, `BATCH-PATCH-027`).

### Acceptance Criteria

| Spec ID                                                     | Criterion                                                                                                                                                                                                                                                                                                                                                                                              | Status |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-BATCH-POST-015                           | Batch create stores a `multi-select` holding several options, round-tripping the array unchanged                                                                                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-BATCH-POST-016                           | Batch create stores a single-option `multi-select` as a one-element ARRAY, never as a bare scalar                                                                                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-POST-017                           | Batch create stores a `multiple-attachments` field holding several files (sibling array-valued type)                                                                                                                                                                                                                                                                                                   | ✅     |
| API-RECORDS-BATCH-OPERATIONS-ARRAY-FIELDS-REGRESSION        | Developer bulk-imports records carrying array-valued fields                                                                                                                                                                                                                                                                                                                                            | [ ]    |
| API-TABLES-RECORDS-BATCH-POST-030                           | Batch create links records carrying a many-to-many value, as a single create does, and each reads back with exactly the links it was sent (dual-dialect)                                                                                                                                                                                                                                               | ✅     |
| API-RECORDS-BATCH-OPERATIONS-ARRAY-FIELDS-REGRESSION-2      | Developer bulk-imports articles already filed under their labels                                                                                                                                                                                                                                                                                                                                       | ⏳     |
| API-TABLES-RECORDS-BATCH-POST-031                           | A record that carries only many-to-many values is created with its links, by a single create and by a batch, never refused and never skipped (dual-dialect)                                                                                                                                                                                                                                            | ✅     |
| API-RECORDS-BATCH-OPERATIONS-ARRAY-FIELDS-REGRESSION-3      | Developer bulk-imports bookmarks some of which carry nothing but their tags (regression, dual-dialect)                                                                                                                                                                                                                                                                                                 | ⏳     |
| API-TABLES-RECORDS-BATCH-PATCH-015                          | Batch update stores a `multi-select` as an array at arity 0, 1 and many (dual-dialect)                                                                                                                                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-016                          | Batch update stores an `array` field as an array, not JSON (sibling `text[]` type)                                                                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-017                          | Batch update leaves a JSONB array column encoded as JSON (control, dual-dialect)                                                                                                                                                                                                                                                                                                                       | ✅     |
| API-RECORDS-BATCH-OPERATIONS-UPDATE-ARRAY-FIELDS-REGRESSION | Developer bulk-edits records carrying array-valued fields (regression, dual-dialect)                                                                                                                                                                                                                                                                                                                   | [ ]    |
| API-TABLES-RECORDS-BATCH-POST-023                           | Batch create succeeds on a VIEW-BACKED table (returns 201 with the created count), as it does on a plain table                                                                                                                                                                                                                                                                                         | ✅     |
| API-RECORDS-BATCH-OPERATIONS-VIEW-BACKED-REGRESSION         | Developer bulk-imports records into a view-backed table                                                                                                                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-POST-018                           | Batch create on a view-backed table returns a usable record id under `returnRecords: true` (not the string "null")                                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-BATCH-POST-019                           | Batch create on a plain table returns a usable record id (control for the view-backed path)                                                                                                                                                                                                                                                                                                            | ✅     |
| API-RECORDS-BATCH-OPERATIONS-RETURN-RECORDS-REGRESSION      | An importer uses the ids a batch create hands back                                                                                                                                                                                                                                                                                                                                                     | [ ]    |
| API-TABLES-RECORDS-BATCH-POST-020                           | A batch create violating a unique constraint answers 409 CONFLICT (dual-dialect)                                                                                                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-BATCH-POST-021                           | The single-record path answers the same 409, so batching never changes the contract (control)                                                                                                                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-BATCH-POST-022                           | A batch whose unique values do not collide still creates (inverse control)                                                                                                                                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-BATCH-POST-027                           | On PostgreSQL, a batch create colliding on its LAST record leaves 0 rows: a driver-detected failure rolls the whole batch back (control for -028)                                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-POST-028                           | On SQLite the same batch is atomic too: it leaves 0 rows                                                                                                                                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-014                          | A batch update violating a unique constraint answers 409 CONFLICT (dual-dialect)                                                                                                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-BATCH-POST-038                           | A single create whose `unique` value is held by a record the caller may not read under a row-level rule answers the 404 a write out of her reach answers, body for body, and stores nothing; a value held by a record she reads still answers 409                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-POST-039                           | A batch create one of whose records collides with a record the caller may not read answers the same 404 and stores none of the batch; a collision with a record she reads still answers 409                                                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-POST-040                           | A create whose `unique` value sits in a field the caller may write but not read answers the same 404 and stores nothing; an admin, who reads the field, still gets 409                                                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-024                          | A single update moving a record onto a `unique` value held by a record the caller may not read answers the same 404 and changes nothing; a value held by a record she reads still answers 409                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-025                          | A batch update one of whose records would collide with a record the caller may not read answers the same 404 and changes none of the batch; a collision with a record she reads still answers 409                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-026                          | The bulk-form update an HTML page posts answers a refused change as the batch update does (the 404 when a record the caller may not read holds the `unique` value, the 409 when she reads it) and never its success or its redirect; nothing is changed, and an accepted change still redirects                                                                                                        | ✅     |
| API-TABLES-RECORDS-BATCH-POST-041                           | A single create colliding on a `unique` rule spanning several fields answers the same 409, body for body, that a single-field collision answers when the record holding every value of the set is one the caller reads, even while records she may not read share some of its values; when a record she may not read holds the whole set, the 404 a write out of her reach gets, and nothing is stored | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-027                          | A single update moving a record onto a value of a `unique` rule spanning several fields answers 409 and changes nothing when the record holding every value of the set is one the caller reads, the update naming only some of the set's fields; when a record she may not read holds it, the 404 a write out of her reach gets                                                                        | ✅     |
| API-RECORDS-BATCH-OPERATIONS-UNIQUE-STATUS-REGRESSION       | A uniqueness collision answers 409 on every write path, batched or not (regression, dual-dialect)                                                                                                                                                                                                                                                                                                      | [ ]    |
| API-RECORDS-BATCH-OPERATIONS-ATOMICITY-REGRESSION           | A refused batch create leaves the table exactly as it found it (regression)                                                                                                                                                                                                                                                                                                                            | [ ]    |
| API-TABLES-RECORDS-BATCH-POST-042                           | A batch create naming a `formula`, `rollup` or `autonumber` field answers 400 `VALIDATION_ERROR` naming it, as a single create does, and stores none of the batch                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-029                          | A batch update naming a computed field, or clearing one with `null`, answers 400 `VALIDATION_ERROR` naming it, as a single update does, and changes none of the batch                                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-030                          | A bulk-form update naming a computed field, or clearing one with `null`, answers 400 `VALIDATION_ERROR` naming it, never its success or its redirect, and changes no record                                                                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-POST-043                           | A batch create and a CSV import clean a `rich-text` value and check a `url` value as a single create does: an address that is not a web address is refused with the field's message and none of the batch is stored                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-032                          | A batch update and the bulk-form update clean a `rich-text` value and check a `url` value as a single update does: an address that is not a web address is refused with the field's message and none of the batch changes                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-020                         | An upsert cleans a `rich-text` value and checks a `url` value on both its create and its update branch, as the single-record routes do, and writes nothing when an address is not a web address                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-033                          | A batch update and the bulk-form update leave a stored `signature` as it was: a write replacing or clearing it answers the 400 `VALIDATION_ERROR` a single update answers, never the bulk form's redirect, and none of the batch changes                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-034                          | A batch update carrying a many-to-many list adds the links each record names, as a single update does, on PostgreSQL and SQLite                                                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-021                         | An upsert and a CSV import overwriting a matched record leave its stored `signature` as it was, answering the 400 `VALIDATION_ERROR` a single update answers; resending the stored value unchanged is accepted                                                                                                                                                                                         | ✅     |

> **Array-valued fields in a batch create (BATCH-POST-014..017).** A batch
> create stores what a single create stores: a `multi-select`, a
> `multiple-attachments`, a `json` or any other array-valued field reads back
> as the array it was sent, at every length, on both dialects. The
> single-element case (`-016`) is pinned on its own, because a one-element list
> bound as a SQL row constructor is legal scalar syntax: such a write would answer
> `201` and store a bare string. `-017` pins a second field type, so the rule
> holds for the array and not for `multi-select` alone. `-014` holds that a
> refusal carries no driver text (standing rule S4).

> **Many-to-many values in a batch create (BATCH-POST-030).** A batch create
> links its records as a single create does: `201`, each record reading back
> with exactly the links it was sent, either id spelling (DEC-247 point 2).

> **A computed field on a batch or bulk write (BATCH-POST-042, BATCH-PATCH-029/030).** Every batch
> and bulk door refuses a `formula`, `rollup`, `count`, `lookup` or `autonumber` value as the
> single-record doors do: `400`, naming it, and nothing of the request written on any record it
> names (DEC-852).

### Implementation References

- Spec file: [`specs/records-api/batch-operations/batch-write-parity-and-constraint-handling.spec.ts`](../../../../specs/records-api/batch-operations/batch-write-parity-and-constraint-handling.spec.ts)
- Many-to-many in a batch create (BATCH-POST-030): `src/application/use-cases/tables/batch-operations.ts` (`batchCreateProgram`)
- Schema: [`src/domain/models/app/tables/`](../../../../src/domain/models/app/tables/)

---

## US-RECORDS-API-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT: Batch Delete, Restore, and Upsert Records

**As a** developer,
**I want to** delete, restore, or upsert multiple records in a single API call,
**so that** I can efficiently manage bulk data lifecycle and synchronize from external sources.

### API Requests

```json
DELETE /api/tables/1/records/batch
{
  "ids": [1, 2, 3],
  "permanent": false
}
```

```json
POST /api/tables/1/records/batch/restore
{
  "ids": [1, 2, 3]
}
```

```json
POST /api/tables/1/records/upsert
{
  "records": [
    { "fields": { "email": "john@example.com", "name": "John Updated" } },
    { "fields": { "email": "new@example.com", "name": "New User" } }
  ],
  "matchFields": ["email"]
}
```

### Acceptance Criteria

| Spec ID                                                       | Criterion                                                                                                                                                                              | Status |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-BATCH-DELETE-001                           | Returns 200 with soft deleted count                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-002                           | Returns 404 and rolls back transaction on non-existent ID                                                                                                                              | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-003                           | Returns 413 Payload Too Large in the canonical envelope when a batch delete exceeds the 1000 id limit                                                                                  | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-004                           | Returns 401 when not authenticated                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-005                           | Returns 404 for member without delete permission (S1 anti-enumeration)                                                                                                                 | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-006                           | Returns 404 for viewer (S1 anti-enumeration)                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-007                           | Returns 200 for admin with full access                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-008                           | Returns 200 for authenticated user with delete permission                                                                                                                              | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-009                           | Skips already soft-deleted records in batch                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-010                           | Hard deletes batch with permanent=true (admin only)                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-011                           | Batch delete skips already soft-deleted records and returns count of newly deleted only                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-012                           | Admin permanent delete with permanent=true hard deletes records                                                                                                                        | ✅     |
| APP-TABLES-RECORDS-BATCH-DELETE-ERROR-LOG-001                 | Internal batch-delete failure surfaces a sanitized 5xx with stable `code` and a `[tables] batch soft-delete failed` namespaced stderr log (the same convention as the webhook handler) | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-008                          | Enforces maximum batch size of 100 records on restore                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-001                           | Batch upsert creates new records when no match found on matchFields                                                                                                                    | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-002                           | Batch upsert updates existing records when match found on matchFields                                                                                                                  | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-003                           | Batch upsert enforces maximum batch size of 100 records                                                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-004                           | Batch upsert returns 400 when matchFields array is empty                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-005                           | Batch upsert returns 401 when not authenticated                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-006                           | Batch upsert returns response with created and updated counts                                                                                                                          | ✅     |
| API-RECORDS-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT-REGRESSION | Developer completes full batch delete, restore, and upsert workflows (combined)                                                                                                        | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-014                           | A non-JSON body on `POST /records/batch/delete` (and its `DELETE /records/batch` twin) returns the canonical 400 `Invalid JSON body` envelope, not a 500                               | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-011                          | A non-JSON body on `POST /records/batch/restore` returns the canonical 400 `Invalid JSON body` envelope, not a 500                                                                     | ✅     |

> For remaining batch restore acceptance criteria (`API-TABLES-RECORDS-BATCH-RESTORE-001` through `007`, `009`), see [soft-delete-restore.md — US-RECORDS-API-SOFT-DELETE-RESTORE-005](soft-delete-restore.md).
> For single-record upsert acceptance criteria (`API-TABLES-RECORDS-UPSERT-*`), see [upsert-records.md — US-RECORDS-API-UPSERT-RECORDS](upsert-records.md).

> **Live subscriptions.** Every row a batch creates, updates, deletes or restores, and every row an upsert creates or matches, is announced to the table's subscribers one event per row — or as a single `resync` past 100 rows. Those criteria live with the subscription: [real-time-subscriptions.md — US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010](real-time-subscriptions.md) (`APP-REALTIME-073`–`-077`, `-081`, `-082`).

### Implementation References

- Spec file: [`specs/records-api/batch-operations/batch-delete-restore-and-upsert-records.spec.ts`](../../../../specs/records-api/batch-operations/batch-delete-restore-and-upsert-records.spec.ts)
- Schema: [`src/domain/models/app/tables/`](../../../../src/domain/models/app/tables/)

---

## US-RECORDS-API-BATCH-OPERATIONS-UPSERT-PARITY: Batch Upsert Parity and Constraint Handling

**As a** developer synchronizing an external system into a table through `POST /records/upsert`,
**I want to** get back the value I sent and the same rejection wording the other write endpoints use,
**so that** a sync that reports success has actually stored what it was given, and a sync that fails tells me why without leaking database internals.

Upsert is two write paths behind one endpoint: a CREATE branch and an UPDATE branch. Its sibling
[US-RECORDS-API-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT](#us-records-api-batch-operations-delete-restore-upsert-batch-delete-restore-and-upsert-records)
owns the base contract — matching on `matchFields`, batch limits, auth, created/updated counts. This
story owns the three seams both branches share with the paths beside them, specced under `eachDialect`:

1. **Array values** must survive the UPDATE branch at arity 0, 1 and many.
2. **Not-null violations** on the CREATE branch must map to the same client-safe 400 wording batch
   create uses, never a raw 500.
3. **Unique violations** must answer 409 on both branches.

### Acceptance Criteria

| Spec ID                                                      | Criterion                                                                                                                                                                                                                                                                                     | Status |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-BATCH-UPSERT-007                          | Upsert UPDATE branch keeps a single-element array an array instead of storing a bare scalar                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-008                          | Upsert UPDATE branch stores every element of a multi-element array                                                                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-009                          | Upsert UPDATE branch clears an array field to empty rather than failing on an empty row constructor                                                                                                                                                                                           | ✅     |
| API-RECORDS-BATCH-OPERATIONS-UPSERT-ARRAY-REGRESSION         | Developer round-trips an array field through the upsert update branch                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-010                          | Upsert CREATE branch answers 400 with the client-safe CONSTRAINT_MESSAGES wording on a not-null violation, not 500                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-011                          | A complete record still upserts (inverse control for UPSERT-010)                                                                                                                                                                                                                              | ✅     |
| API-RECORDS-BATCH-OPERATIONS-UPSERT-CONSTRAINT-REGRESSION    | Developer gets the same 400 wording from upsert as from batch create                                                                                                                                                                                                                          | [ ]    |
| API-TABLES-RECORDS-BATCH-UPSERT-012                          | Upsert CREATE branch answers 409 CONFLICT on a unique violation (dual-dialect)                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-013                          | Upsert UPDATE branch answers 409 CONFLICT on a unique violation (dual-dialect)                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-014                          | Both branches still upsert when no unique value collides (inverse control for UPSERT-012/013)                                                                                                                                                                                                 | ✅     |
| API-RECORDS-BATCH-OPERATIONS-UPSERT-UNIQUE-STATUS-REGRESSION | Both upsert branches answer 409 on a unique collision and still upsert when nothing collides (regression, dual-dialect)                                                                                                                                                                       | [ ]    |
| API-TABLES-RECORDS-BATCH-UPSERT-015                          | An upsert whose merge value is held only by a record in the trash creates a live record and leaves the trashed one untouched, and replaying it updates the live record, on both engines                                                                                                       | ✅     |
| API-RECORDS-BATCH-OPERATIONS-UPSERT-TRASH-REGRESSION         | A sync re-creating a deleted record creates it instead of updating the trash (regression, dual-dialect)                                                                                                                                                                                       | [ ]    |
| API-TABLES-RECORDS-BATCH-UPSERT-016                          | An upsert whose create branch would duplicate a `unique` value held by a record the caller may not read, merged on another field or on that value itself, answers the 404 a write out of her reach answers and changes nothing; a value held by a record she reads still answers 409          | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-017                          | An upsert whose update branch would move the caller's own record onto a `unique` value held by a record she may not read answers the same 404 and changes nothing; a value held by a record she reads still answers 409                                                                       | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-018                          | An upsert colliding on a `unique` rule spanning several fields answers the 409 on both branches and writes nothing when the record holding every value of the set is one the caller reads, and the 404 a write out of her reach gets on both branches when a record she may not read holds it | ✅     |
| API-TABLES-RECORDS-BATCH-POST-024                            | Batch create resolves INHERITED permissions exactly as the single-record path does: a member denied on `POST /records` is denied on `POST /records/batch`, and no row lands                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-POST-025                            | Batch create honours a `group:` grant exactly as the single-record path does: a group member allowed on `POST /records` is allowed on the batch path                                                                                                                                          | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION               | The batch path grants and refuses exactly what the single-record path does                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-013                          | Batch delete honours a `group:` grant. A group member allowed elsewhere is not refused on the batch path                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-018                           | Batch update honours a `group:` grant exactly as the single-record PATCH does                                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-019                           | A batch update naming one record more than once is checked against everything it writes to that record, its entries applied in order, so a second entry cannot hide a change the row-level rules refuse                                                                                       | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-2             | The batch mutation gates honour group grants (regression)                                                                                                                                                                                                                                     | [ ]    |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-3             | A batch cannot hide a hand-off behind a second entry for the same record                                                                                                                                                                                                                      | [ ]    |
| API-TABLES-RECORDS-BATCH-POST-029                            | A batch create linking a row a row-level read rule hides answers as a link to a missing row and creates nothing                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-020                           | A batch update linking a row of a table the caller may not read answers as a link to a missing row and updates nothing, and an admin still links it                                                                                                                                           | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-4             | A batch cannot tell a hidden link target from a missing one, and an admin still links it                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-015                          | A permanent batch delete answers a member granted delete the 404 the single-record permanent delete answers, on both batch routes, and destroys nothing                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-016                          | An admin's permanent batch delete removes live rows for good, as the single-record permanent delete does                                                                                                                                                                                      | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-5             | An admin permanently deletes parcels alone and in a batch                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-BATCH-POST-032                            | A caller holding the viewer account role whom a table with row-level rules admits through her assignment role or her group is answered by the batch create, update and delete routes exactly as by the single-record routes, and a batch writes only what its single-record twin would        | ✅     |
| API-TABLES-RECORDS-BATCH-POST-033                            | A caller holding the viewer account role whom a table names in its write grants, by name or through `all`, creates, updates, deletes and upserts by batch exactly as she does one record at a time                                                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-POST-034                            | A caller holding the viewer account role whom a table reaches only through her group reads it but writes nothing on it, one record at a time or by batch                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-POST-035                            | A caller holding the viewer account role named in the write grants of a table she may not read is refused its writes on stored records exactly as a member is, alone or by batch                                                                                                              | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-017                          | The app's top custom role permanently deletes live rows alone and through both batch routes, as the built-in admin does                                                                                                                                                                       | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-8             | A viewer writes nothing through her group, nor on a table she may not read, alone or by batch                                                                                                                                                                                                 | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-9             | A viewer a table names writes by batch as she does one record at a time                                                                                                                                                                                                                       | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-10            | The top custom role permanently deletes parcels alone and in a batch                                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-018                          | In an app whose custom role outranks `admin`, the built-in admin still permanently deletes through both batch routes                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-019                          | In the same app the top custom role permanently deletes by batch, and a role below `admin` is refused on both batch routes                                                                                                                                                                    | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-11            | An outranked built-in admin still deletes for good by batch                                                                                                                                                                                                                                   | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-12            | The top custom role deletes for good by batch and a role below admin does not                                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-020                          | A member without delete permission is refused a bulk-form delete with the 404 the single-record delete answers, and no record is removed                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-022                           | A member without update permission is refused a bulk-form update with the 404 the single-record update answers, and no record changes                                                                                                                                                         | ✅     |
| API-RECORDS-BATCH-PERMISSION-PARITY-REGRESSION-13            | A member is refused a bulk-form cancel or reschedule with the 404 a single record answers, and nothing changes                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-028                           | An update of a record its writer's list does not admit, on a table where a grant admits the rows she reads, answers exactly as an update of a record that does not exist, status and body, alone and by batch, and changes nothing                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-021                          | A delete of a record its writer's list does not admit answers exactly as a delete of a record that does not exist, status and body, alone and on both batch routes, and deletes nothing                                                                                                       | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-031                           | A batch update in which one record breaks a rule of the table writes no record, and the `400` lists each refused record with its position, the rule and its message                                                                                                                           | ✅     |
| API-TABLES-RECORDS-BATCH-UPSERT-019                          | An upsert whose matched record breaks a lock of the table writes no record, and the `400` lists the refused row with its position                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-022                          | A batch delete including a record a lock keeps from deletion deletes no record, and the `400` lists the refused record                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-BATCH-PATCH-035                           | A bulk-form update takes at most 100 records, as the batch update does: 101 are refused whole with 400 naming the limit and change nothing, 100 are applied, and a caller without update permission still gets 404                                                                            | ✅     |
| API-TABLES-RECORDS-BATCH-DELETE-023                          | A bulk-form delete takes at most 100 records, as the batch delete does: 101 are refused whole with 400 naming the limit and remove nothing, 100 are removed, and a caller without delete permission still gets 404                                                                            | ✅     |

### A record its writer's list does not admit is a missing record (`PATCH-028`, `DELETE-021`)

A writer is a reader too. On a table where a grant admits the rows she reads, a record no grant of hers names is, to every write, a record that does not exist: the single update and delete, the batch update and both batch delete routes answer it exactly as a missing id, status and body, and change nothing.

### A bulk change takes at most 100 records (`PATCH-035`, `DELETE-023`)

The bulk-form update and the bulk-form delete behind a data table's selection toolbar take at most 100 records per request, the most the batch update and the batch delete of the records API take. A request naming more is refused whole with `400`, its message naming the limit, before any record is read, and nothing changes; the page puts the rows back and shows its error message. The limit is counted on the ids as sent. A caller who may not change the table is still answered `404` first, whatever the count.

### The bulk form routes refuse with 404 (`DELETE-020`, `PATCH-022`)

The two form-encoded bulk routes behind a data table's selection toolbar, `POST /records/bulk-delete` and `POST /records/bulk-update`, refuse a caller without the delete or update permission with the `404` the single-record routes answer.

### Implementation References

- Spec file: [`specs/records-api/batch-operations/batch-upsert-parity-and-constraint-handling.spec.ts`](../../../../specs/records-api/batch-operations/batch-upsert-parity-and-constraint-handling.spec.ts)
- Schema: [`src/domain/models/app/tables/`](../../../../src/domain/models/app/tables/)

---

## Regression Tests

| Spec ID                                                         | Workflow                                                  | Status |
| --------------------------------------------------------------- | --------------------------------------------------------- | ------ |
| `API-RECORDS-BATCH-OPERATIONS-CREATE-UPDATE-REGRESSION`         | Developer batch creates and updates records (combined)    | `[x]`  |
| `API-RECORDS-BATCH-OPERATIONS-CREATE-UPDATE-REGRESSION-2`       | A full batch update stays set-based on every engine       | `[x]`  |
| `API-RECORDS-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT-REGRESSION` | Developer batch deletes, restores, and upserts (combined) | `[x]`  |

---

## Coverage Summary

| User Story                                            | Title                                       | Spec Count | Status  |
| ----------------------------------------------------- | ------------------------------------------- | ---------- | ------- |
| US-RECORDS-API-BATCH-OPERATIONS-CREATE-UPDATE         | Batch Create and Update Records             | 29         | Partial |
| US-RECORDS-API-BATCH-OPERATIONS-WRITE-PARITY          | Batch Write Parity and Constraint Handling  | 27         | Partial |
| US-RECORDS-API-BATCH-OPERATIONS-DELETE-RESTORE-UPSERT | Batch Delete, Restore, and Upsert Records   | 21         | Partial |
| US-RECORDS-API-BATCH-OPERATIONS-UPSERT-PARITY         | Batch Upsert Parity and Constraint Handling | 16         | Partial |
| **Total**                                             |                                             | **93**     |         |
