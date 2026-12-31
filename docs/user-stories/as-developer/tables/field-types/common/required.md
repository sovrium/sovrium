# Required Field Property

> **Feature Area**: Tables - Field Types - Common Properties
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-COMMON-REQUIRED: Required Field Property

**As a** developer,
**I want to** make fields required,
**so that** I can enforce data completeness.

### Configuration

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
        required: true
      - id: 2
        name: bio
        type: long-text
        required: false # default
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-FIELD-REQUIRED-001        | Rejects NULL values when a field has `required: true` (column is NOT NULL)                                               | ✅     |
| APP-TABLES-FIELD-REQUIRED-002        | Allows NULL values when a field has `required: false` (the default)                                                      | ✅     |
| APP-TABLES-FIELD-REQUIRED-003        | Fails migration when adding a NOT NULL constraint to a column with existing NULL values                                  | ✅     |
| APP-TABLES-FIELD-REQUIRED-004        | Rejects an INSERT missing any required field when a table has multiple required fields (the UPDATE path is not asserted) | ✅     |
| APP-TABLES-FIELD-REQUIRED-REGRESSION | User can complete full required field workflow                                                                           | ✅     |

### Implementation References
