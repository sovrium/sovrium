# Deleted By Fields

> **Feature Area**: Tables - Field Types - Deleted By
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SYSTEM-DELETED-BY: Deleted By Fields

**As a** developer,
**I want to** track which user deleted each record,
**so that** I can implement audit trails for deletions.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                              | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-DELETED-BY-001        | Creates a PostgreSQL TEXT NULL column                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-BY-002        | Stores the deleting user reference when a record is soft-deleted                                       | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-BY-003        | Clears `deleted_by` when a record is restored                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-BY-004        | Supports querying who deleted records via `JOIN` on the users table                                    | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-BY-005        | The person who deleted a record, when a view filters on it, gets a btree index for fast deletion audit | ✅     |
| APP-TABLES-FIELD-TYPES-DELETED-BY-REGRESSION | User can complete full deleted-by workflow                                                             | ✅     |

### Implementation References

---
