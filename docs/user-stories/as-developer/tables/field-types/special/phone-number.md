# Phone Number Fields

> **Feature Area**: Tables - Field Types - Phone Number
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SPECIAL-PHONE-NUMBER: Phone Number Fields

**As a** developer,
**I want to** define phone number fields,
**so that** I can store contact phone numbers.

### Configuration

```yaml
tables:
  - id: 1
    name: contacts
    fields:
      - id: 1
        name: phone
        type: phone-number
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                               | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-PHONE-NUMBER-001        | Creates PostgreSQL VARCHAR column                                                                       | ✅     |
| APP-TABLES-FIELD-PHONE-NUMBER-002        | Stores all formats as-is without validation, including international phone numbers in different formats | ✅     |
| APP-TABLES-FIELD-PHONE-NUMBER-003        | Rejects a duplicate phone number when the field declares a unique constraint                            | ✅     |
| APP-TABLES-FIELD-PHONE-NUMBER-004        | Supports NOT NULL constraint when required                                                              | ✅     |
| APP-TABLES-FIELD-PHONE-NUMBER-005        | A phone number a view looks records up by gets a btree index for fast lookups                           | ✅     |
| APP-TABLES-FIELD-PHONE-NUMBER-REGRESSION | User can complete full phone number workflow                                                            | ✅     |

### Implementation References

---
