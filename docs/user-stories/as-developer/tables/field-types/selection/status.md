# Status Fields

> **Feature Area**: Tables - Field Types - Status
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SELECTION-STATUS: Status Fields

**As a** developer,
**I want to** define status fields for workflow states,
**so that** I can track record lifecycle stages.

### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: status
        type: status
        required: true
        options:
          - pending
          - processing
          - shipped
          - delivered
          - cancelled
        default: pending
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                             | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-STATUS-001        | Creates PostgreSQL VARCHAR column                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-002        | Enforces CHECK constraint for valid statuses                                                                                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-003        | Enforces NOT NULL and UNIQUE constraints when the field is `required` / `unique`                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-004        | Applies the DEFAULT value when a row is inserted without providing a value                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-005        | A status field a view filters on gets a btree index for fast status filtering                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-006        | Rejects a status field configured with an empty options array                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-007        | Rejects a status field configured with duplicate option values                                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-008        | Rejects a status field whose option color is not a valid hex format                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-009        | Creating a record through the records API with a status that is not a declared option is refused with 422 naming the field and listing the allowed values, before anything is written | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-010        | Updating a record to a status that is not a declared option is refused with the same 422, and the stored status is left unchanged                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-STATUS-REGRESSION | User can complete full status workflow                                                                                                                                                | ✅     |

### Implementation References

---
