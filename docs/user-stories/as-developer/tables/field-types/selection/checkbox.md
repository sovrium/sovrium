# Checkbox Fields

> **Feature Area**: Tables - Field Types - Checkbox
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SELECTION-CHECKBOX: Checkbox Fields

**As a** developer,
**I want to** define checkbox fields for boolean values,
**so that** I can store yes/no, active/inactive states.

### Configuration

```yaml
tables:
  - id: 1
    name: tasks
    fields:
      - id: 1
        name: is_completed
        type: checkbox
        default: false
      - id: 2
        name: is_urgent
        type: checkbox
        default: false
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                        | Status |
| ------------------------------------------ | ---------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-CHECKBOX-001        | Creates PostgreSQL BOOLEAN column                                | ✅     |
| APP-TABLES-FIELD-TYPES-CHECKBOX-002        | Stores true/false values                                         | ✅     |
| APP-TABLES-FIELD-TYPES-CHECKBOX-003        | Supports NOT NULL constraint (always required)                   | ✅     |
| APP-TABLES-FIELD-TYPES-CHECKBOX-004        | Supports DEFAULT value                                           | ✅     |
| APP-TABLES-FIELD-TYPES-CHECKBOX-005        | A checkbox a view filters on gets a btree index for fast queries | ✅     |
| APP-TABLES-FIELD-TYPES-CHECKBOX-REGRESSION | User can complete full checkbox workflow                         | ✅     |

### Implementation References

---
