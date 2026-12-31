# Email Fields

> **Feature Area**: Tables - Field Types - Email
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SPECIAL-EMAIL: Email Fields

**As a** developer,
**I want to** define email fields with validation,
**so that** I can store valid email addresses.

### Configuration

```yaml
tables:
  - id: 1
    name: contacts
    fields:
      - id: 1
        name: email
        type: email
        required: true
        unique: true
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                  | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-EMAIL-001        | Creates PostgreSQL VARCHAR(255) column                                                                     | ✅     |
| APP-TABLES-FIELD-EMAIL-002        | Normalizes email to lowercase                                                                              | ✅     |
| APP-TABLES-FIELD-EMAIL-003        | Supports UNIQUE constraint                                                                                 | ✅     |
| APP-TABLES-FIELD-EMAIL-004        | Supports NOT NULL constraint when required                                                                 | ✅     |
| APP-TABLES-FIELD-EMAIL-005        | A unique email a view looks records up by is served by its unique index, with no second index beside it    | ✅     |
| APP-TABLES-FIELD-EMAIL-006        | Rejects malformed email on write                                                                           | ✅     |
| APP-TABLES-FIELD-EMAIL-007        | Rejects malformed email on update, leaving a row that already holds one editable through its other columns | ✅     |
| APP-TABLES-FIELD-EMAIL-REGRESSION | User can complete full email workflow                                                                      | ✅     |

### Implementation References
