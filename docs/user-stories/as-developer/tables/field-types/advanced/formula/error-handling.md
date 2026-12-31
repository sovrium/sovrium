# Formula Fields — Error Handling

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ERROR-HANDLING: Error Handling

**As a** developer,
**I want to** formula fields to reject invalid expressions,
**so that** I get clear errors for missing fields, circular dependencies, and syntax errors.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                       | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-123        | Rejects formula when referenced field does not exist                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-124        | Rejects circular formula dependencies                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-125        | Rejects formula with invalid syntax                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-216        | COUNTA counts the non-empty arguments and COUNTALL every argument of a formula, on both engines | ⏳     |
| APP-TABLES-FIELD-TYPES-FORMULA-REGRESSION | User can complete full formula workflow                                                         | ✅     |

> **`COUNTA` and `COUNTALL` (`-216`)** are formula functions counting their own arguments, as in
> Airtable and Jotform (DEC-1536, Amendment A2 point 1).

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
