# Rollup Fields

> **Feature Area**: Tables - Field Types - Rollup
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-ROLLUP: Rollup Fields

**As a** developer,
**I want to** define rollup fields that aggregate values from related records,
**so that** I can compute summaries like SUM, AVG, MIN, MAX, COUNT.

### Configuration

```yaml
tables:
  - id: 1
    name: customers
    fields:
      - id: 1
        name: total_spent
        type: rollup
        relationshipField: orders
        relatedField: total
        aggregation: SUM
      - id: 2
        name: completed_total
        type: rollup
        relationshipField: orders
        relatedField: total
        aggregation: SUM
        filters:
          and:
            - field: status
              operator: equals
              value: completed
            - field: amount
              operator: greaterThan
              value: 0
```

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                             | Status |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-ROLLUP-001                     | Computes SUM of related numeric values                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-002                     | Returns a COUNT aggregation of related records                                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-003                     | Supports AVG, MIN, and MAX statistical aggregations                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-004                     | Aggregates efficiently across multiple parent records with GROUP BY                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-005                     | Creates a VIEW to encapsulate the rollup aggregation logic                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-006                     | Counts non-empty values with the COUNTA aggregation                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-007                     | Counts all linked records with the COUNTALL aggregation, including empty values                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-008                     | Supports MIN and MAX aggregation with date fields                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-009                     | Applies conditions to filter the rollup aggregation                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-010                     | Returns unique values with the ARRAYUNIQUE aggregation                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-011                     | Rejects a rollup field when `relationshipField` does not exist                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-012                     | Rejects a rollup field when `relationshipField` is not a relationship type                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-013                     | Rejects a rollup when the aggregation function is invalid for the field type                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-014                     | Resolves FK column via `reciprocalField` when `foreignKey` is omitted                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-015                     | A view-backed (rollup) table with a `created-at` column accepts an insert (records API and form) and stamps the timestamp                             | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-016                     | A view-backed (rollup) create returns the real new id (not `"null"`) and dispatches the record-create event                                           | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-017                     | A raw INSERT with an explicit id on a view-backed (rollup) table preserves that id so foreign keys resolve                                            | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-REGRESSION              | User can complete full rollup workflow                                                                                                                | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-VIEW-INSERT-REGRESSION  | View-backed insert stamps created-at and returns a real id + create event, cross-dialect                                                              | [ ]    |
| APP-TABLES-FIELD-TYPES-ROLLUP-018                     | Infers the FK column when the child has exactly one relationship back to the parent (no `foreignKey`, no `reciprocalField`)                           | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-019                     | Keeps honouring an explicit `foreignKey` over any inferred candidate (precedence guard)                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-FK-INFERENCE-REGRESSION | Developer rolls up linked records without declaring a `foreignKey`                                                                                    | [ ]    |
| APP-TABLES-FIELD-TYPES-ROLLUP-020                     | An unrecognised aggregation is refused, and every supported one still decodes                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-021                     | The refusal names the offending value and the vocabulary that would have worked                                                                       | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-VOCABULARY-REGRESSION   | A rollup aggregation is a term from the vocabulary or it is refused by name                                                                           | [ ]    |
| APP-TABLES-FIELD-TYPES-ROLLUP-022                     | An ARRAYUNIQUE rollup boots on SQLite and answers a real array                                                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-ARRAYUNIQUE-REGRESSION  | A developer rolls up distinct values and reads the same array on either engine                                                                        | [ ]    |
| APP-TABLES-FIELD-TYPES-ROLLUP-COUNTA-REGRESSION       | A developer counts non-empty values over a numeric and a text column on either engine                                                                 | [ ]    |
| APP-TABLES-FIELD-TYPES-ROLLUP-023                     | MIN/MAX is accepted for orderable columns and refused for those the engines disagree on                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-MINMAX-TEXT-REGRESSION  | A developer rolls up the first and last name alphabetically on either engine                                                                          | [ ]    |
| APP-TABLES-FIELD-TYPES-ROLLUP-024                     | SUM and AVG are accepted over a `number`, a `rating` and a `progress` field and compute on both engines                                               | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-025                     | A rollup filtered on a date being empty or not empty boots on both engines and keeps the right related records                                        | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-026                     | A MIN or MAX rollup over a date reads as that day through the records API, on both engines                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-REGRESSION-2            | A training team averages its reviews and an equipment desk tracks its open loans, on either engine                                                    | [ ]    |
| APP-TABLES-FIELD-TYPES-ROLLUP-027                     | A rollup filtered by an `and` group boots and sums only the related records meeting every condition, on both engines                                  | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-028                     | A rollup filtered by an `or` group sums every related record meeting at least one condition                                                           | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-029                     | A rollup filtered by an `and` group holding one condition sums like the same condition written flat                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-030                     | A nested group mixing a condition that takes no value (`isEmpty`) is applied as written                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-031                     | A SUM over a `currency` field is displayed in that field's currency, through the records API and on a page                                            | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-032                     | A rollup declaring only `format: currency` takes its currency from the field it sums                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-033                     | A rollup's own display properties (`currency`, `precision`, ...) override what it inherits from the field it sums                                     | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-034                     | Through a many-to-many link with reciprocal fields, aggregates the linked records, written from either side                                           | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-035                     | Through a many-to-many link declared on one side only, aggregates the linked records                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-036                     | `sovrium seed` writes many-to-many links under a count and a rollup, and both read them                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-037                     | Through a many-to-one link, aggregates the one linked record, or none                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-038                     | A config `sovrium validate` accepts, with a count and a rollup through a many-to-many link, seeds and boots                                           | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-039                     | Through a one-to-one link, aggregates the one linked record, or none                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-040                     | A rollup whose filter compares to `$currentUser`, with `equals` or `notEquals`, is refused when the config is read, and the refusal names the field   | ✅     |
| APP-TABLES-FIELD-TYPES-ROLLUP-041                     | A `$currentUser` reference nested inside an `and` or `or` group is refused the same way, while the same group on a literal value boots and aggregates | ✅     |

### The aggregation vocabulary (`-020` to `-023`)

`aggregation` takes one of eight terms, matched case-insensitively: `SUM`, `COUNT`, `AVG`, `MIN`,
`MAX`, `COUNTA`, `COUNTALL`, `ARRAYUNIQUE`. Any other text is refused when the config is read, and
the refusal names the value and the vocabulary.

- **`ARRAYUNIQUE`** answers a real array of distinct values on both engines, whatever the type of the
  field it reads. `mapAggregationToSql` delegates to `distinctArrayAggExpression`, which emits
  `ARRAY_AGG` on PostgreSQL and `json_group_array` on SQLite, both cast to text.
- **`COUNTA`** compares the value as text (`nonEmptyValuePredicate`): `0`, `false` and a date count,
  `NULL` and `''` do not.
- **`SUM` and `AVG`** take a numeric field. `COUNT`, `COUNTA`, `COUNTALL` and `ARRAYUNIQUE` take any
  field: every combination starts on both engines.
- **`MIN` and `MAX`** take text-backed, numeric and temporal fields. The rule is an allow-list, so a
  field type added later is refused rather than assumed orderable. A checkbox, a JSON value and a
  geolocation are refused because PostgreSQL has no order for them, and a `multi-select` because the
  two engines would answer a different shape.

### A `one-to-many` with no `foreignKey` (`-018`, `-019`)

The engine infers the child's foreign key when exactly one relationship field on the child points
back at the parent, which is the common shape. With zero or several candidates there is no
defensible guess, so the config is refused at validation time and the refusal names the candidates.
An explicit `foreignKey` always wins, then `reciprocalField`. The parent's own relationship field
names the key only for a `many-to-one`, where it is the foreign key column.

`count` and `rollup` share one resolver
(`src/infrastructure/database/lookup/lookup-foreign-key.ts`), so the rule is the same for both.

### View-backed INSERT behavior (DEC-047)

A rollup field materializes its table as a VIEW over a `<table>_base` table with an INSTEAD OF INSERT
trigger. Two rules follow, on both engines (DEC-047):

1. **An omitted column takes its default.** An insert that leaves out a `created-at` stamps it, through
   the records API and a form (`-015`).
2. **A create answers the real id** and dispatches the record-create event, as on a plain table, so
   navigate-after-create and create-triggered automations work (`-016`).

### Grouped filters (`-027` to `-030`, DEC-456)

`filters` on a rollup takes the view grammar: a condition, or an `and` / `or` group nested at will. One
alias-aware recursive filter walker serves rollup, count and lookup.

### Currency display (`-031` to `-033`, DEC-457)

A SUM, AVG, MIN or MAX rollup over a `currency` field **inherits** that field's code and display
settings; the rollup also accepts the five display properties a formula accepts, which override what
it inherits. A counting aggregation and a non-currency source inherit nothing. A formula keeps its
"explicit, never inferred" rule: it may reference several fields or none, while a rollup has exactly
one source field.

### Through a many-to-many, many-to-one or one-to-one link (`-034` to `-039`)

A rollup aggregates through every relation direction a relationship field can declare: through a
many-to-many link, the related records reached by the junction rows of each record, whichever side
wrote the link; through a many-to-one or a one-to-one link, the one linked record or none (`-037`,
`-039`). Records in the trash are skipped, on both engines (DEC-748). A config `sovrium validate`
accepts seeds and boots (`-038`). The count story carries the same criteria for the count field
(`-013` to `-017`).

### A rollup never names its reader (`-040`, `-041`)

A rollup is computed once, in the table's view, and every reader reads the same value, so a filter
comparing to `$currentUser` has no reader to resolve. `sovrium validate`, and every boot, refuses any
`$currentUser` reference in the filter of a count, a rollup or a lookup, wherever it sits in the
filter tree, and names the field (DEC-847). A filter on a literal value is unaffected. A per-reader
number or list is a view filtered on `$currentUser`, which is resolved per request.

### Implementation References

- **Trigger generation**: `generateLookupViewTriggers`
- **E2E spec**: `specs/tables/field-types/advanced/rollup.spec.ts`
