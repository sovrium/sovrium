# Long Text Fields

> **Feature Area**: Tables - Field Types - Long Text
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-TEXT-LONG-TEXT: Long Text Fields

**As a** developer,
**I want to** define long text fields for unlimited text content,
**so that** I can store descriptions, notes, and multi-paragraph content.

### Configuration

```yaml
tables:
  - id: 1
    name: posts
    fields:
      - id: 1
        name: content
        type: long-text
        required: true
      - id: 2
        name: summary
        type: long-text
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                               | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-LONG-TEXT-001        | Creates PostgreSQL TEXT column                                                          | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-002        | Stores unlimited length text                                                            | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-003        | Supports NOT NULL constraint when required                                              | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-004        | A long text a view filters on gets no btree index: a long text is searched by its words | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-005        | Applies the DEFAULT value when a row is inserted without providing a value              | ✅     |
| APP-TABLES-FIELD-LONG-TEXT-REGRESSION | User can complete full long text workflow                                               | ✅     |

### Implementation References

---
