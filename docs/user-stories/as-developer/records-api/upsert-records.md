# Upsert Records

> **Feature Area**: Records API - Create or Update
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `POST /api/tables/:tableId/records/upsert`
> **E2E Specs**: `specs/api/tables/{tableId}/records/upsert/post.spec.ts`

---

## Overview

Sovrium supports upsert (insert or update) operations for records. When a record with matching unique field values exists, it's updated; otherwise, a new record is created. This enables idempotent operations and simplifies sync workflows.

---

## US-RECORDS-API-UPSERT-RECORDS: Upsert Single Record

**As a** developer,
**I want to** upsert records based on unique field values,
**so that** I can create or update records in a single API call.

### API Request

```json
POST /api/tables/1/records/upsert
{
  "fields": {
    "email": "john@example.com",
    "name": "John Doe",
    "status": "active"
  },
  "matchFields": ["email"]
}
```

### Response (Created)

```json
{
  "id": 123,
  "operation": "created",
  "record": {
    "id": 123,
    "email": "john@example.com",
    "name": "John Doe",
    "status": "active"
  }
}
```

### Response (Updated)

```json
{
  "id": 123,
  "operation": "updated",
  "record": {
    "id": 123,
    "email": "john@example.com",
    "name": "John Doe",
    "status": "active"
  }
}
```

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                | Status |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-UPSERT-001                      | Returns 200 OK with created record when no match found                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-UPSERT-002                      | Returns 200 OK with updated record when match found                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-UPSERT-003                      | Returns 400 and rolls the whole batch back on a validation error                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-UPSERT-004                      | Returns 401 when not authenticated                                                                                                                                                                                                                                                       | ✅     |
| API-TABLES-RECORDS-UPSERT-005                      | Returns 404 when member lacks create permission (S1 anti-enumeration)                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPSERT-006                      | Returns 404 when member lacks update permission on update (S1 anti-enumeration)                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-UPSERT-007                      | Returns 404 for a viewer (S1 anti-enumeration)                                                                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-UPSERT-008                      | Returns 404 when creating with a write-protected field (S1 anti-enumeration)                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-UPSERT-009                      | Returns 404 when updating a write-protected field (S1 anti-enumeration)                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-UPSERT-010                      | Returns 400 `VALIDATION_ERROR` when the payload carries readonly fields (`id`, `created_at`)                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-UPSERT-011                      | Filters protected fields from upsert (id, created_at)                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPSERT-012                      | Returns 200 with every field visible for an admin, alongside the `created`/`updated` operation counts                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-UPSERT-013                      | A member with combined create/update permissions upserts a mixed batch; the restricted `salary` field is filtered out of every returned record                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-UPSERT-014                      | Accepts an omitted required field that declares a `default`, on the create AND the update branch, agreeing with `POST /records`                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-UPSERT-015                      | Answers to the table's row-level rules as a PATCH and a create do: a row the caller may not read is never merged onto (the record is judged as a create of it instead), and handing a row of theirs to someone else, or creating one outside their scope, returns 404 and writes nothing | ✅     |
| API-TABLES-RECORDS-UPSERT-REGRESSION               | User can complete full upsert workflow                                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-UPSERT-016                      | Answers a link to a row the caller may not read as a link to a missing row, on both branches, and writes nothing                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-UPSERT-LINK-TARGET-REGRESSION   | An upsert cannot tell a hidden link target from a missing one                                                                                                                                                                                                                            | [ ]    |
| API-TABLES-RECORDS-UPSERT-017                      | Accepts on the update branch a many-to-one key the matched row already holds, even one the caller may not read                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-UPSERT-LINK-TARGET-REGRESSION-2 | An upsert re-sending a hidden key its matched row already holds goes through                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-UPSERT-018                      | On a table with row-level rules, an upsert admits each caller exactly as a create and an update of its records do (a role her assignment gives her included) and writes only for the callers it admits                                                                                   | ✅     |
| API-TABLES-RECORDS-UPSERT-019                      | An upsert matching only a record its writer's list does not admit answers exactly as an upsert matching no record, and leaves that record as it was                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-UPSERT-020                      | An upsert that leaves out a required field its writer may not read is refused without naming that field, while a missing required field she may read is still named                                                                                                                      | ✅     |

> **Live subscriptions.** Every row a batch creates, updates, deletes or restores, and every row an upsert creates or matches, is announced to the table's subscribers one event per row — or as a single `resync` past 100 rows. Those criteria live with the subscription: [real-time-subscriptions.md — US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010](real-time-subscriptions.md) (`APP-REALTIME-073`–`-077`, `-081`, `-082`).

> **Webhooks and record automations (DEC-396).** An upsert fires the table's webhooks and record automations for every record it creates (`create`) or matches and updates (`update`), once per record. The criteria live with the webhooks: [table-webhooks.md — US-TABLES-TABLE-WEBHOOKS-007](../tables/table-webhooks.md).

### Implementation References

---

## Regression Tests

| Spec ID                                | Workflow                      | Status |
| -------------------------------------- | ----------------------------- | ------ |
| `API-TABLES-RECORDS-UPSERT-REGRESSION` | User performs upsert workflow | `[x]`  |

---

## Coverage Summary

| User Story            | Title                | Spec Count            | Status   |
| --------------------- | -------------------- | --------------------- | -------- |
| US-RECORDS-UPSERT-001 | Upsert Single Record | 14                    | Complete |
| **Total**             |                      | **14 + 1 regression** |          |
