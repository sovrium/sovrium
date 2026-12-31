# Formula Fields — Mathematical Functions

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-MATH: Mathematical Functions

**As a** developer,
**I want to** use mathematical functions in formula fields,
**so that** I can compute numeric transformations like rounding, roots, and logarithms.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                             | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-006 | Computes absolute value with ABS function                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-007 | Computes average with inline calculation                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-008 | Rounds up with CEIL function                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-009 | Rounds to nearest even number with EVEN formula                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-010 | Computes exponential with EXP function                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-011 | Rounds down with FLOOR function                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-012 | Truncates to integer with TRUNC function                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-013 | Computes logarithm with LOG function                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-014 | Computes natural logarithm with LN function                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-015 | Finds maximum with GREATEST function                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-016 | Finds minimum with LEAST function                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-017 | Computes modulo with MOD function                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-018 | Rounds to nearest odd number with ODD formula                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-019 | Computes power with POWER function                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-020 | Rounds down with TRUNC for precision                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-021 | Rounds up with precision calculation                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-022 | Computes square root with SQRT function                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-023 | Computes sum of multiple fields                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-024 | Converts text to number with CAST                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-025 | Counts non-null values with CASE expression                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-026 | Returns first non-null value with COALESCE                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-126 | Decimal-result formula over INTEGER columns does not truncate division (GENERATED column path)        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-127 | Decimal-result formula over INTEGER columns does not truncate division (trigger / formula-chain path) | ✅     |

### Integer Division Must Not Truncate in Decimal Formulas

When a `resultType: 'decimal'` (or other numeric) formula divides INTEGER source columns, e.g. `heures + minutes / 60` over two `integer` fields, the result is the true decimal value (`2.5`), not the integer-truncated value (`2`). In Postgres, `integer / integer` truncates unless an operand is cast to a numeric type, so every road that computes a formula (the generated column, the trigger and the view) wraps numeric column references in a `CAST(... AS <numeric>)`.

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
- **GENERATED column generator**: `src/infrastructure/database/sql/sql-column-generators.ts`
- **TRIGGER generator**: `src/infrastructure/database/formula/formula-trigger-generators.ts`
