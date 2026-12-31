# Array Fields

> **Feature Area**: Tables - Field Types - Array
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-ARRAY: Array Fields

**As a** developer,
**I want to** define array fields for lists of values,
**so that** I can store multiple values of the same type.

### Configuration

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: skills
        type: array
        itemType: text
        maxItems: 20
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                         | Status |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-ARRAY-001                  | Creates a PostgreSQL TEXT array column                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-002                  | Generates a real TEXT[] column, shown by PostgreSQL `= ANY`, `&&` and `array_length` working on it                | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-003                  | Enforces the maximum array size via a CHECK constraint                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-004                  | An array field a view sorts on gets no index                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-005                  | Generates a real TEXT[] column, shown by PostgreSQL `array_append`, `array_remove` and index access working on it | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-REGRESSION           | User can complete full array workflow                                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-006                  | Accepts the documented `itemType` alias (`string`) and emits a usable text array column                           | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-007                  | Refuses an `itemType` that names no SQL element type, at config validation                                        | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-008                  | Create, list and update return an `array` field as an ARRAY on both engines, never the JSON string SQLite stores  | ✅     |
| APP-TABLES-FIELD-TYPES-ARRAY-ITEM-TYPE-REGRESSION | An array field resolves its element type before reaching DDL                                                      | [ ]    |

### Implementation References
