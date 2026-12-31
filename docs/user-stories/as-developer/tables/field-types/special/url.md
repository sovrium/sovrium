# URL Fields

> **Feature Area**: Tables - Field Types - URL
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-SPECIAL-URL: URL Fields

**As a** developer,
**I want to** define URL fields with validation,
**so that** I can store valid web addresses.

### Configuration

```yaml
tables:
  - id: 1
    name: resources
    fields:
      - id: 1
        name: website
        type: url
      - id: 2
        name: documentation_link
        type: url
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                            | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-URL-001        | Creates PostgreSQL TEXT column                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-FIELD-URL-002        | Stores both protocols correctly when inserting URLs with different protocols                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-URL-003        | Supports UNIQUE constraint                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-URL-004        | Supports NOT NULL constraint when required                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-URL-005        | A unique URL a view looks records up by is served by its unique index, with no second index beside it                                                                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-URL-006        | Rejects malformed URL on form submission                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-FIELD-URL-007        | Rejects malformed or scheme-less URL on update, leaving a row that already holds one editable through its other columns                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-URL-008        | Accepts only web addresses: an absolute `http` or `https` address, whatever the case of its scheme, is stored as written; a script, inline-data, mail, `ftp` or credential-carrying address is refused with the field's message on create, on update and on a form submission, and nothing is stored | ✅     |
| APP-TABLES-FIELD-URL-REGRESSION | User can complete full URL workflow                                                                                                                                                                                                                                                                  | ✅     |

### Implementation References
