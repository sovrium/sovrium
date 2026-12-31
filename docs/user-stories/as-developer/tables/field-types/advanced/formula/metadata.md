# Formula Fields — Record Metadata

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-METADATA: Record Metadata Access

**As a** developer,
**I want to** access record metadata in formula fields,
**so that** I can reference system columns like ID and timestamps in computations.

### Acceptance Criteria

| Spec ID                            | Criterion                       | Status |
| ---------------------------------- | ------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-082 | Returns record ID               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-083 | Returns created timestamp       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-084 | Returns last modified timestamp | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
