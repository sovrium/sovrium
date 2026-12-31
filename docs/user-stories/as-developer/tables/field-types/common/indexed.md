# Indexed Field Property

> **Feature Area**: Tables - Field Types - Common Properties
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-COMMON-INDEXED: Indexed Field Property

**As a** developer,
**I want to** have the fields my app reads indexed without declaring an index,
**so that** queries stay fast as a table grows and writes carry no index nobody reads.

### Configuration

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
      - id: 2
        name: created_at
        type: datetime
    views:
      # The engine indexes `email` (compared) then `created_at` (sorted):
      # one index, sovrium_users_email_created_at. A field may not
      # declare `indexed`; the key is refused.
      - id: by_email
        name: By email
        filters: { field: email, operator: equals, value: alice@example.com }
        sorts: [{ field: created_at, direction: desc }]
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                              | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-INDEXED-001        | A field a view filters on gets a btree index named `sovrium_<table>_<field>`                                                           | ✅     |
| APP-TABLES-FIELD-INDEXED-002        | A field no view, data source or rule compares or sorts on gets no index, leaving only the primary-key index                            | ✅     |
| APP-TABLES-FIELD-INDEXED-003        | A timestamp a view sorts on gets an index serving date range and ORDER BY queries                                                      | ✅     |
| APP-TABLES-FIELD-INDEXED-004        | The field a view groups by gets an index serving WHERE and GROUP BY on it                                                              | ✅     |
| APP-TABLES-FIELD-INDEXED-005        | A text field a view sorts on gets an index serving prefix searches and ORDER BY                                                        | ✅     |
| APP-TABLES-FIELD-INDEXED-006        | A field declaring `indexed`, true or false, is refused, the message saying the engine derives indexes from how the app reads the table | ✅     |
| APP-TABLES-FIELD-INDEXED-REGRESSION | User can complete full indexed field workflow                                                                                          | ✅     |

### Implementation References

---
