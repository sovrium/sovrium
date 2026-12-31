# Formula Fields — Operators & Edge Cases

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-OPERATORS: Operators & Edge Cases

**As a** developer,
**I want to** use comparison operators and handle edge cases in formula fields,
**so that** I can build robust formulas that handle type coercion, nulls, and complex expressions.

### Acceptance Criteria

| Spec ID                            | Criterion                               | Status |
| ---------------------------------- | --------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-088 | Computes modulo with % operator         | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-089 | Handles NULL in arithmetic              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-090 | Handles division by zero                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-091 | Coerces number to text                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-092 | Coerces text to number                  | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-093 | Handles nested function calls           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-094 | Concatenates with & operator equivalent | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-095 | Compares with = operator                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-096 | Compares with != operator               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-097 | Compares with < operator                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-098 | Compares with > operator                | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-099 | Compares with <= operator               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-100 | Compares with >= operator               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-101 | Applies unary minus operator            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-102 | Respects parentheses grouping           | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-103 | Mixes arithmetic and text               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-104 | Coerces boolean to text                 | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-105 | Coerces date to text                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-106 | Handles empty string                    | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-107 | Handles whitespace in formulas          | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-108 | Handles case sensitivity in field names | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-109 | Handles reserved word escaping          | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-110 | Handles long formula expressions        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-111 | Handles deeply nested expressions       | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-112 | Supports multiple formula fields        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-113 | References another formula field        | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-114 | Handles all NULL inputs                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
