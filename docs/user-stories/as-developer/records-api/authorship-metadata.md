# Authorship Metadata

> **Feature Area**: Records API - Authorship Tracking
> **Schema**: `src/domain/models/app/tables/fields/field-types/user/` (`created-by-field.ts`, `updated-by-field.ts`, `deleted-by-field.ts`)
> **API Routes**: All Records CRUD endpoints (`POST`, `PATCH`, `DELETE`, `POST /restore`)
> **E2E Specs**: `specs/records-api/authorship-metadata.spec.ts`

---

## Overview

Sovrium automatically tracks record authorship using three system field types: `created-by`, `updated-by`, and `deleted-by`. When these fields are configured on a table, the Records API auto-populates them from the authenticated user session during create, update, and delete operations. These fields are always read-only via the API -- users cannot manually set or override them.

**Relationship to field-type specs**: The field-type specs (`APP-TABLES-FIELD-TYPES-CREATED-BY-*`, etc.) validate DB-level schema behavior (column creation, FK constraints, triggers). This user story covers the **Records API behavior** -- how CRUD endpoints populate and expose these fields.

**Auth-conditional behavior**: When authentication is enabled, authorship fields are populated from the session user ID. When authentication is disabled (no auth strategy configured), authorship fields are `NULL`.

**API response structure**: Authorship fields (`createdBy`, `updatedBy`, `deletedBy`) are **system metadata** — they appear at the record root level alongside `createdAt`, `updatedAt`, and `deletedAt`, NOT inside the `fields` object. The `fields` object contains only user-defined field values.

---

## US-RECORDS-API-AUTHORSHIP-METADATA: Records API Authorship Metadata

**As a** developer,
**I want to** have authorship fields (`createdBy`, `updatedBy`, `deletedBy`) automatically populated and exposed by the Records API during create, update, delete, restore, and batch operations,
**so that** I can track who created, modified, and deleted each record for audit purposes without manual input, and so that audit trail data cannot be forged.

### Created By on Record Creation

```json
POST /api/tables/1/records
{
  "fields": {
    "title": "New Task"
  }
}
```

Response:

```json
{
  "id": "1",
  "fields": {
    "title": "New Task"
  },
  "createdBy": "user-uuid-123",
  "createdAt": "2025-01-15T10:30:00Z",
  "updatedAt": "2025-01-15T10:30:00Z"
}
```

### Updated By on Record Update

```json
PATCH /api/tables/1/records/1
{
  "fields": {
    "title": "Updated Task Title"
  }
}
```

Response:

```json
{
  "id": "1",
  "fields": {
    "title": "Updated Task Title"
  },
  "createdBy": "user-uuid-123",
  "updatedBy": "user-uuid-456",
  "createdAt": "2025-01-15T10:30:00Z",
  "updatedAt": "2025-01-15T11:00:00Z"
}
```

### Deleted By on Soft Delete

```
DELETE /api/tables/1/records/1
```

Database state after deletion:

```sql
SELECT deleted_by, deleted_at FROM tasks WHERE id = 1;
-- deleted_by: 'user-uuid-123', deleted_at: '2025-01-15T10:30:00Z'
```

### Read-Only Enforcement

```json
POST /api/tables/1/records
{
  "fields": {
    "title": "New Task",
    "created_by": "fake-user-id"
  }
}
```

The API silently ignores the `createdBy` value provided by the user and sets it from the authenticated session.

### Multi-User Scenarios

1. Alice creates a record -> `createdBy: Alice`, `updatedBy: Alice`
2. Bob updates the record -> `createdBy: Alice`, `updatedBy: Bob`
3. Charlie deletes the record -> `createdBy: Alice`, `updatedBy: Bob`, `deletedBy: Charlie`

### Batch & List Behavior

Authorship fields are correctly set during batch create, update, and delete operations, and are included in single-record GET responses and list responses for every record.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                            | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RECORDS-AUTHORSHIP-001          | createdBy is auto-set to current user ID on record creation                                                                                                                          | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-002          | createdBy is included in the API response after creation                                                                                                                             | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-003          | createdBy is stored in the database with correct user ID                                                                                                                             | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-005          | updatedBy is auto-set to current user ID on record update                                                                                                                            | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-006          | updatedBy reflects the updating user, not the original creator                                                                                                                       | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-007          | updatedBy is set to same value as createdBy on initial creation                                                                                                                      | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-008          | updatedBy is included in the API response after update                                                                                                                               | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-009          | deletedBy is auto-set to current user ID on soft delete                                                                                                                              | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-010          | deletedBy is NULL for active (non-deleted) records                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-011          | deletedBy is cleared (set to NULL) when record is restored                                                                                                                           | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-012          | deletedBy is included in trash listing response                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-013          | API ignores user-provided createdBy value on create                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-014          | API ignores user-provided updatedBy value on update                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-015          | API ignores user-provided deletedBy value on delete                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-016          | Different users are tracked across create, update, delete operations                                                                                                                 | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-017          | createdBy remains unchanged after update by different user                                                                                                                           | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-018          | Batch create sets createdBy on all records to the current user                                                                                                                       | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-019          | Batch update sets updatedBy on all records to the current user                                                                                                                       | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-020          | Batch delete sets deletedBy on all records to the current user                                                                                                                       | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-021          | createdBy is included in GET single record response                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-022          | updatedBy is included in GET single record response                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-023          | Authorship fields are included in list records response for each record                                                                                                              | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-032          | A change never rewrites who made a record: a created-by value sent on a PATCH, the edit form or a batch update is ignored, and the record keeps its author                           | ✅     |
| API-TABLES-RECORDS-AUTHORSHIP-033          | An automation never writes who made, changed or deleted a record either: on its update and its upsert the engine stamps them, and the config that tries gets a warning when it loads | ✅     |
| API-RECORDS-AUTHORSHIP-METADATA-REGRESSION | Full authorship metadata lifecycle across CRUD, restore, and batch operations                                                                                                        | ✅     |

### Implementation References

- **Field Type Schema**: `src/domain/models/app/tables/fields/field-types/user/created-by-field.ts`
- **Field Type Schema**: `src/domain/models/app/tables/fields/field-types/user/updated-by-field.ts`
- **Field Type Schema**: `src/domain/models/app/tables/fields/field-types/user/deleted-by-field.ts`
- **Batch Operations**: `specs/api/tables/{tableId}/records/batch/`

---

## Coverage Summary

| User Story                         | Title                           | Spec Count | Status   |
| ---------------------------------- | ------------------------------- | ---------- | -------- |
| US-RECORDS-API-AUTHORSHIP-METADATA | Records API Authorship Metadata | 22         | Complete |
| **Total**                          |                                 | **22**     |          |
