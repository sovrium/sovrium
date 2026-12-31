# JSON Fields

> **Feature Area**: Tables - Field Types - JSON
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-JSON: JSON Fields

**As a** developer,
**I want to** define JSON fields for flexible structured data,
**so that** I can store arbitrary JSON objects.

### Configuration

```yaml
tables:
  - id: 1
    name: settings
    fields:
      - id: 1
        name: preferences
        type: json
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                             | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-JSON-001        | Creates PostgreSQL JSONB column                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-JSON-002        | Generates a real JSONB column, shown by PostgreSQL `->` and `->>` extraction (including chained access) working on it | ✅     |
| APP-TABLES-FIELD-TYPES-JSON-003        | Generates a real JSONB column, shown by PostgreSQL `@>` containment and `?` key-existence working on it               | ✅     |
| APP-TABLES-FIELD-TYPES-JSON-004        | A JSON field a view sorts on gets no index                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-JSON-005        | Generates a real JSONB column, shown by PostgreSQL `jsonb_set` in-place updates working on it                         | ✅     |
| APP-TABLES-FIELD-TYPES-JSON-REGRESSION | User can complete full JSON workflow                                                                                  | ✅     |

### Implementation References
