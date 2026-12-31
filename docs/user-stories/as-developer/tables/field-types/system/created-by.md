# Created By Fields

> **Feature Area**: Tables - Field Types - Created By
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SYSTEM-CREATED-BY: Created By Fields

**As a** developer,
**I want to** track which user created each record,
**so that** I can implement audit trails and ownership.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                   | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-CREATED-BY-001        | Creates a PostgreSQL TEXT NOT NULL column                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-BY-002        | Populates created_by with the authenticated caller on an API write, resolvable by `JOIN` on the users table | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-BY-003        | Keeps created_by at the original author when a different user updates the record (updated_by moves instead) | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-BY-004        | Supports efficient filtering by creator, counting and joining records per creator                           | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-BY-005        | The creator a view filters on gets a btree index for fast creator filtering                                 | ✅     |
| APP-TABLES-FIELD-TYPES-CREATED-BY-REGRESSION | User can complete full created-by workflow                                                                  | ✅     |

### Implementation References

---
