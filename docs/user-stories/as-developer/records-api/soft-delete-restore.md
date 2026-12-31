# Soft Delete & Restore

> **Feature Area**: Records API - Delete & Recovery
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `DELETE /api/tables/:tableId/records/:recordId`, `POST /api/tables/:tableId/records/:recordId/restore`
> **E2E Specs**: `specs/records-api/soft-delete-restore/`

---

## Overview

Sovrium implements soft delete as the default deletion strategy. Records are marked with a `deleted_at` timestamp rather than being permanently removed. This enables recovery, audit trails, and compliance with data retention policies. Permanent deletion is available for admins when required.

The acceptance criteria below are organized into two consolidated user stories that mirror the two E2E spec files:

- **DELETE** (`specs/records-api/soft-delete-restore/delete.spec.ts`) — soft delete, permanent delete, cascade delete behavior, and the trash listing endpoint.
- **RESTORE** (`specs/records-api/soft-delete-restore/restore-and-query.spec.ts`) — restoring a single record, batch restore, and including deleted records in queries.

---

## US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE: Delete

**As a** developer,
**I want to** soft delete records (with optional permanent delete and configurable cascade behavior) and browse a trash view,
**so that** records can be recovered if deleted by mistake, comply with data erasure requirements, and related records are handled appropriately.

### API Requests

```
DELETE /api/tables/1/records/123
DELETE /api/tables/1/records/123?permanent=true
GET    /api/tables/1/trash
```

### Configuration

```yaml
tables:
  - id: 1
    name: orders
    permissions:
      delete: ['admin', 'member'] # Also governs restore
    fields:
      - id: 1
        name: customer_id
        type: relationship
        relatedTable: customers
        onDelete: cascade # cascade | set-null | restrict
```

### Acceptance Criteria

| Spec ID                                                       | Criterion                                                                                                                                                                                                                                                            | Status |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-DELETE-001                                 | Returns 204 No Content and soft deletes record                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-DELETE-002                                 | Returns 404 Not Found for non-existent record                                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-DELETE-003                                 | Returns 401 when not authenticated                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-DELETE-004                                 | Returns 404 for member without delete permission (S1 anti-enumeration)                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-DELETE-005                                 | Returns 404 for viewer with read-only access (S1 anti-enumeration)                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-DELETE-006                                 | Returns 204 for admin with full access                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-DELETE-007                                 | Returns 204 for authenticated user with delete permission                                                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-DELETE-008                                 | Permanently removes record from database with permanent=true                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-DELETE-009                                 | Denies permanent delete to a non-admin even when granted `delete`: permanent delete is admin-only on every table and deliberately not configurable                                                                                                                   | ✅     |
| API-TABLES-RECORDS-DELETE-010                                 | Cascades permanent delete to related records if configured                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-DELETE-011                                 | Logs permanent delete operation to activity history                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-DELETE-012                                 | Soft deletes cascade to child records with onDelete: cascade                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-DELETE-013                                 | Sets foreign key to NULL with onDelete: set-null                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-DELETE-014                                 | Returns 400 when onDelete: restrict and children exist                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-DELETE-015                                 | Cascade operations are atomic (all or nothing)                                                                                                                                                                                                                       | ✅     |
| API-TABLES-TRASH-001                                          | Returns 200 OK with only soft-deleted records                                                                                                                                                                                                                        | ✅     |
| API-TABLES-TRASH-002                                          | Returns 401 Unauthorized for unauthenticated requests                                                                                                                                                                                                                | ✅     |
| API-TABLES-TRASH-003                                          | Returns 404 Not Found for viewer without read access (S1 anti-enumeration)                                                                                                                                                                                           | ✅     |
| API-TABLES-TRASH-004                                          | Supports pagination, filters, and sorting                                                                                                                                                                                                                            | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION             | Developer can complete full soft/permanent/cascade/trash workflow                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-DELETE-016                                 | DELETE on a VIEW-BACKED table with an explicitly declared `deleted_at` removes the record                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-DELETE-017                                 | The deleted record disappears from the view-backed list and `pagination.total` decrements                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-DELETE-018                                 | DELETE on a VIEW-BACKED table works on the DEFAULT soft-delete, with no field declared                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-DELETE-019                                 | DELETE on a VIEW-BACKED table works when the `deleted-at` field carries a custom name                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-DELETE-020                                 | DELETE on a PLAIN table works with a custom-named `deleted-at` field (control for 019)                                                                                                                                                                               | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-DELETE-VIEW-BACKED-REGRESSION | Developer deletes a record from a view-backed table and it stays deleted                                                                                                                                                                                             | [ ]    |
| API-TABLES-RECORDS-DELETE-021                                 | Every records route answers 404 to an id that is not a record key (a word, trailing text, a fraction, an out-of-range integer) on both engines                                                                                                                       | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-2           | A caller probing record ids learns nothing from their shape, on either engine                                                                                                                                                                                        | [ ]    |
| API-TABLES-TRASH-005                                          | The trash listing applies every filter the live listing applies (`in`, `notIn`, `startsWith`, `endsWith`, `isEmpty`, `isNotEmpty`, `isNull`, `isNotNull`, `isTrue` and `isFalse`) and answers the same rows, on `?deleted=true` and on `GET /trash`, on both engines | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-3           | An operator filters the trash and gets the rows the live listing would have given, on either engine                                                                                                                                                                  | [ ]    |
| API-TABLES-RECORDS-DELETE-022                                 | A member granted `delete` who purges a record (`?purge=true`) is answered 404, as for a missing record, and the record and its attached file survive                                                                                                                 | ✅     |
| API-TABLES-RECORDS-DELETE-023                                 | The app's top custom role, admin-equivalent, permanently deletes and purges a record as the built-in admin does                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-DELETE-024                                 | A custom role below the top is refused a permanent delete and a purge with 404 and nothing is deleted, while the built-in admin keeps both                                                                                                                           | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-4           | Only an admin-equivalent role erases a document for good, by permanent delete or by purge                                                                                                                                                                            | ✅     |
| API-TABLES-RECORDS-DELETE-025                                 | In an app whose custom role outranks `admin`, the built-in admin still permanently deletes and purges a record                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-DELETE-026                                 | In the same app the top custom role permanently deletes and purges, and a role below `admin` is refused as for a missing record                                                                                                                                      | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-5           | An outranked built-in admin still deletes for good                                                                                                                                                                                                                   | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-DELETE-REGRESSION-6           | The top custom role deletes for good and a role below admin does not                                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-DELETE-027                                 | A permanent delete of a record other rows still link to answers 409 `CONFLICT` naming the linking table, instead of a validation error about a submitted value, and the record survives                                                                              | ✅     |
| API-TABLES-RECORDS-DELETE-028                                 | A purge refused because other rows still link to the record answers 409 `CONFLICT`, and the record and its stored file both survive                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-DELETE-029                                 | A purge of a record already in the trash removes the record and its stored file                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-DELETE-030                                 | A purge of a record already in the trash fires no second record-delete automation event, while a live record deleted for good fires one                                                                                                                              | ✅     |
| API-TABLES-RECORDS-DELETE-031                                 | A permanent delete of a record tied to several others ends its links, from either side, and keeps the others                                                                                                                                                         | ✅     |

> **Soft delete on a view-backed table (DELETE-016..020).** A table carrying a
> view-computed field (`lookup` / `rollup` / `count`) is materialised as a VIEW.
> A `DELETE` that answers **204** removes the record from every read there as on
> a plain table, on both dialects, whatever the config says about the tombstone:
>
> | Table shape | Tombstone declaration | Criterion  |
> | ----------- | --------------------- | ---------- |
> | plain       | platform default      | DELETE-001 |
> | plain       | custom `archived_at`  | DELETE-020 |
> | view-backed | explicit `deleted_at` | DELETE-016 |
> | view-backed | platform default      | DELETE-018 |
> | view-backed | custom `archived_at`  | DELETE-019 |
>
> DELETE-018 is the zero-config path every table takes, which
> `docs/architecture/patterns/soft-delete-by-default.md` promises works with
> nothing declared. The tombstone column is not a declared field, so the view's
> `INSTEAD OF UPDATE` trigger has to write it explicitly: without it, the update
> returns a row, the route answers 204, and the record is still there.
>
> The specs declare `foreignKey` explicitly on the one-to-many, to isolate them
> from the inference of that key.

### An id that is not a record key answers 404 (`DELETE-021`)

Every single-record route (read, update, delete, the form update and delete, restore, history and
comments) answers `404` to such an id, on both engines, exactly as for a key no record holds.

### Implementation References

- **E2E Spec**: `specs/records-api/soft-delete-restore/delete.spec.ts`
- **Schema**: `src/domain/models/app/tables/`

---

## US-RECORDS-API-SOFT-DELETE-RESTORE-RESTORE: Restore and Query

**As a** developer,
**I want to** restore soft-deleted records (individually or in bulk) and optionally include deleted records in queries,
**so that** users can recover accidentally deleted data and display historical data or audit trails.

### API Requests

```
POST /api/tables/1/records/123/restore
POST /api/tables/1/records/batch/restore
GET  /api/tables/1/records?includeDeleted=true
GET  /api/tables/1/records?includeDeleted=only
```

### Response

```json
{
  "id": 123,
  "deleted_at": null,
  "restored_at": "2025-01-15T11:00:00Z"
}
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                                                                                                                                  | Status |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-RESTORE-001                       | Returns 200 OK and clears `deleted_at` on the restored record                                                                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-RESTORE-002                       | Returns 404 for a non-existent record id                                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-RESTORE-003                       | Returns 400 for a record that is not deleted                                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-RESTORE-004                       | Returns 401 when not authenticated                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-RESTORE-005                       | Returns 404 for a viewer (S1 anti-enumeration)                                                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-RESTORE-006                       | Returns 200 for member with delete permission (restore reuses the delete gate)                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-RESTORE-007                       | Creates an activity log entry when a record is restored                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-RESTORE-008                       | Captures user_id who restored the record                                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-RESTORE-009                       | A refused restore answers 404 on a table with row-level permissions and on one without                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-RESTORE-010                       | Restoring a record whose `unique` value a live record now holds answers 409 with `code: CONFLICT` and a message naming the field (never the value), and leaves the record in the trash; once the value is free, the restore goes through, on both engines                                  | ✅     |
| API-TABLES-RECORDS-RESTORE-011                       | Restoring a record whose `unique` value is now held by a live record the caller may not read answers the 404 a write out of her reach answers, body for body, naming no field, and leaves the record in the trash; a clash with a live record she reads still answers 409 naming the field | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-001                 | Returns 200 OK with array of restored records                                                                                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-002                 | Restores all specified records in single transaction                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-003                 | Returns 400 when any record ID is invalid                                                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-004                 | Returns 401 when not authenticated                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-005                 | Returns 404 when user lacks the `delete` permission that governs restore (S1)                                                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-006                 | Skips records that are not deleted                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-007                 | Returns 404 and rolls back when any record ID is missing                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-009                 | Logs batch restore operation to activity history                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-010                 | Enforces the same delete permission as single-record restore                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-012                 | A batch restore that would leave two live records sharing a `unique` value, with a live record or between two restored ones, answers 409 and restores nothing of the batch; a batch with no conflict goes through, on both engines                                                         | ✅     |
| API-TABLES-RECORDS-BATCH-RESTORE-013                 | A batch restore one of whose records would clash with a live record the caller may not read answers the same 404 and restores nothing of the batch; a clash with a live record she reads still answers 409                                                                                 | ✅     |
| API-TABLES-RECORDS-INCLUDE-DELETED-001               | Excludes deleted records by default                                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-INCLUDE-DELETED-002               | includeDeleted=true includes both active and deleted records                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-INCLUDE-DELETED-003               | Allows member to use includeDeleted                                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-INCLUDE-DELETED-004               | Correctly counts deleted vs active in pagination                                                                                                                                                                                                                                           | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-RESTORE-REGRESSION   | Developer can complete full restore/batch-restore/query workflow                                                                                                                                                                                                                           | ✅     |
| API-RECORDS-SOFT-DELETE-RESTORE-RESTORE-REGRESSION-2 | Developer cannot restore a record into a duplicate, alone or in a batch                                                                                                                                                                                                                    | ✅     |

> **Live subscriptions.** A restored record reaches the table's subscribers as an `insert`, the inverse of the soft-delete's `delete`: [real-time-subscriptions.md — US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010](real-time-subscriptions.md) (`APP-REALTIME-076`).

### Implementation References

- **E2E Spec**: `specs/records-api/soft-delete-restore/restore-and-query.spec.ts`
- **Schema**: `src/domain/models/app/tables/`

---

## Coverage Summary

| User Story                                 | Title             | Spec Count            | Status   |
| ------------------------------------------ | ----------------- | --------------------- | -------- |
| US-RECORDS-API-SOFT-DELETE-RESTORE-DELETE  | Delete            | 19 + 1 regression     | Complete |
| US-RECORDS-API-SOFT-DELETE-RESTORE-RESTORE | Restore and Query | 24 + 2 regression     | Complete |
| **Total**                                  |                   | **43 + 3 regression** |          |
