# Updated By Fields

> **Feature Area**: Tables - Field Types - Updated By
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SYSTEM-UPDATED-BY: Updated By Fields

**As a** developer,
**I want to** track which user last modified each record,
**so that** I can implement audit trails.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                        | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-TYPES-UPDATED-BY-001        | Creates a PostgreSQL TEXT column, nullable until first update                                    | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-BY-002        | Reflects the most recent editor user ID after each update                                        | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-BY-003        | Supports efficient filtering by last editor, counting and joining tasks per editor               | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-BY-004        | Supports a dual audit trail with `created_by`: the creator is preserved while the editor changes | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-BY-005        | The last editor a view filters on gets a btree index for fast editor filtering                   | ✅     |
| APP-TABLES-FIELD-TYPES-UPDATED-BY-REGRESSION | User can complete full updated-by workflow                                                       | ✅     |

### Implementation References

---
