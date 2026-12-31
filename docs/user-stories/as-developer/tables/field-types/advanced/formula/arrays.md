# Formula Fields — Array Functions

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ARRAYS: Array Functions

**As a** developer,
**I want to** use array functions in formula fields,
**so that** I can manipulate multi-value data within computed columns.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                        | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-076 | Joins array elements with ARRAY_TO_STRING                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-077 | Gets unique array elements                                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-078 | Removes empty elements from array                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-079 | Flattens nested arrays                                                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-080 | Slices array elements                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-081 | Counts array elements                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-217 | flatten in a formula refuses the boot on both engines, naming the function and saying neither engine provides it | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
