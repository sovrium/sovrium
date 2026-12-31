# Formula Fields

> **Feature Area**: Tables - Field Types - Formula
> **Schema**: `src/domain/models/app/tables/`

---

## Overview

Formula fields allow developers to define computed columns using SQL-based expressions. Formulas are compiled to PostgreSQL `GENERATED ALWAYS AS` columns for zero-runtime-overhead computed values.

### Configuration

```yaml
tables:
  - id: 1
    name: order_items
    fields:
      - id: 1
        name: quantity
        type: integer
        required: true
      - id: 2
        name: unit_price
        type: decimal
        required: true
      - id: 3
        name: total
        type: formula
        formula: 'quantity * unit_price'
        resultType: decimal
```

## Sub-Features

| File                                  | US ID                                                   | Spec Count | Description                                   |
| ------------------------------------- | ------------------------------------------------------- | ---------- | --------------------------------------------- |
| [Core](./core.md)                     | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-CORE`           | 5          | Basic arithmetic, concatenation, conditionals |
| [Math](./math.md)                     | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-MATH`           | 21         | ABS, CEIL, FLOOR, SQRT, LOG, etc.             |
| [Strings](./strings.md)               | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-STRINGS`        | 20         | LEFT, RIGHT, SUBSTR, REPLACE, etc.            |
| [Logical](./logical.md)               | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-LOGICAL`        | 11         | IF, OR, XOR, SWITCH, BLANK, etc.              |
| [Date & Time](./date-time.md)         | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-DATE-TIME`      | 18         | Date arithmetic, extraction, formatting       |
| [Arrays](./arrays.md)                 | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ARRAYS`         | 6          | JOIN, UNIQUE, COMPACT, FLATTEN, etc.          |
| [Metadata](./metadata.md)             | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-METADATA`       | 3          | Record ID, created_at, modified_at            |
| [Regex](./regex.md)                   | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-REGEX`          | 3          | Match, extract, replace with patterns         |
| [Operators](./operators.md)           | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-OPERATORS`      | 28         | Comparison, coercion, edge cases              |
| [Use Cases](./use-cases.md)           | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-USE-CASES`      | 7          | Invoice totals, age, slugs, etc.              |
| [Error Handling](./error-handling.md) | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-ERROR-HANDLING` | 3+1        | Missing fields, circular deps, syntax         |
| [Language](./language.md)             | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-LANGUAGE`       | 29         | Grammar, coercions, errors, refusals, reads   |
| [Catalogue](./catalogue.md)           | `US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-CATALOGUE`      | 12         | The table tools' functions on both engines    |

### The same language in a sheet

A `sheet` field's cells use this formula language too, computed by the engine rather than by the database: the same catalogue and the same coercions, with a sheet's own references (`B2`, `B2:B9`, `Costs!B2`) in place of field names, error values (`#DIV/0!`, `#REF!`…) where a table formula stores blank, and an empty cell read as 0 by an operator where a blank field keeps an operator's result blank. Those criteria live with the sheet: [`sheet.md`](../../../../pages/data-components/sheet.md) (APP-PAGES-SHEET-010, -011, -027) and [`sheet/formulas.md`](../../../../pages/data-components/sheet/formulas.md) (APP-PAGES-SHEET-050 to -054).

### Implementation References

- **Schema**: `src/domain/models/app/tables/`
- **E2E Spec**: `specs/tables/field-types/advanced/formula/`
