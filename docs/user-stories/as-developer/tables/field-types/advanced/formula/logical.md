# Formula Fields — Logical Functions

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-LOGICAL: Logical Functions

**As a** developer,
**I want to** use logical functions in formula fields,
**so that** I can implement conditional logic, boolean operations, and null handling.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                    | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-047 | Evaluates IF with CASE WHEN expression                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-048 | Evaluates OR logical operator                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-049 | Evaluates XOR logical operator                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-050 | Evaluates SWITCH with CASE expression                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-051 | Returns TRUE boolean constant                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-052 | Returns FALSE boolean constant                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-053 | Returns NULL with BLANK expression                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-054 | Handles error with custom expression                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-055 | Detects errors with guarded expression                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-056 | Checks for blank with IS NULL                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-057 | Uses COALESCE for default values                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-209 | Computes spreadsheet-style IF formulas on PostgreSQL, nested and two-argument forms included | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-210 | Computes the same IF formulas on SQLite as on PostgreSQL                                     | ✅     |

### IF on both engines

`IF(condition, then, else)` is the spreadsheet spelling of `CASE WHEN condition THEN then ELSE else END`, and the formula field's own schema example uses it. SQLite provides an `if` function; PostgreSQL does not. The engine rewrites `IF` into `CASE` before the SQL reaches either engine: the two-argument form is blank when its condition is not met, a blank condition takes the other branch, and nested calls are rewritten from the outside in. Decisions in [DEC-991](../../../../../decisions.md).

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
