# Code Fields

> **Feature Area**: Tables - Field Types - Code
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-CODE: Code Fields

**As a** developer,
**I want to** define code fields with syntax highlighting,
**so that** I can store and edit source code with proper language support.

### Configuration

```yaml
tables:
  - id: 1
    name: scripts
    fields:
      - id: 1
        name: source_code
        type: code
        language: javascript
        lineNumbers: true
        tabSize: 2
      - id: 2
        name: config
        type: code
        language: yaml
        minLines: 5
        maxLines: 30
```

### Acceptance Criteria

| Spec ID                                | Criterion                                       | Status |
| -------------------------------------- | ----------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-CODE-001        | Creates PostgreSQL TEXT column for code storage | ✅     |
| APP-TABLES-FIELD-TYPES-CODE-002        | Requires language property in schema            | ✅     |
| APP-TABLES-FIELD-TYPES-CODE-003        | Supports lineNumbers and tabSize options        | ✅     |
| APP-TABLES-FIELD-TYPES-CODE-004        | Supports minLines and maxLines constraints      | ✅     |
| APP-TABLES-FIELD-TYPES-CODE-005        | Stores and retrieves code content as plain text | ✅     |
| APP-TABLES-FIELD-TYPES-CODE-REGRESSION | User can complete full code field workflow      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/code-field.ts`
- **SQL Mapping**: `src/infrastructure/database/sql/sql-type-mappings.ts` (`code: 'TEXT'`)
- **Editor**: CodeMirror 6 via `@uiw/react-codemirror`
- **Docs**: `docs/infrastructure/ui/codemirror.md`
