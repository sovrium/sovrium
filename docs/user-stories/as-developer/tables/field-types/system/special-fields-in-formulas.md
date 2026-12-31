# Special Fields in Formulas

> **Feature Area**: Tables - Field Types - Special Fields in Formulas
> **Schema**: `src/domain/models/app/tables/index.ts`

---

## US-TABLES-FIELD-TYPES-SYSTEM-SPECIAL-FIELDS-IN-FORMULAS: Special Fields in Formulas

**As a** developer,
**I want to** reference automatic system fields (id, created_at, updated_at, deleted_at) in formula expressions,
**so that** I can create computed columns based on system-managed values.

### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - id: 1
        name: order_age_days
        type: formula
        formula: 'EXTRACT(DAY FROM NOW() - created_at)'
        resultType: integer
      - id: 2
        name: last_modified_date
        type: formula
        formula: 'DATE(updated_at)'
        resultType: date
      - id: 3
        name: is_deleted
        type: formula
        formula: 'deleted_at IS NOT NULL'
        resultType: boolean
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                | Status |
| ------------------------------------ | ------------------------------------------------------------------------ | ------ |
| APP-TABLES-SPECIAL-FIELDS-001        | Allows formula to reference id without explicit field definition         | ✅     |
| APP-TABLES-SPECIAL-FIELDS-002        | Allows formula to reference created_at without explicit field definition | ✅     |
| APP-TABLES-SPECIAL-FIELDS-003        | Allows formula to reference updated_at without explicit field definition | ✅     |
| APP-TABLES-SPECIAL-FIELDS-004        | Allows formula to reference deleted_at without explicit field definition | ✅     |
| APP-TABLES-SPECIAL-FIELDS-005        | Automatically creates deleted_at column on all tables                    | ✅     |
| APP-TABLES-SPECIAL-FIELDS-006        | Automatically creates index on deleted_at column                         | ✅     |
| APP-TABLES-SPECIAL-FIELDS-REGRESSION | User can complete full special fields workflow                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`
