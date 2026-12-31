# Count Fields

> **Feature Area**: Tables - Field Types - Count
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-ADVANCED-COUNT: Count Fields

**As a** developer,
**I want to** define count fields that aggregate related records,
**so that** I can display counts of linked records.

### Configuration

```yaml
tables:
  - id: 1
    name: customers
    fields:
      - id: 1
        name: order_count
        type: count
        relationshipField: orders
      - id: 2
        name: completed_order_count
        type: count
        relationshipField: orders
        filters:
          field: status
          operator: equals
          value: completed
      - id: 3
        name: high_value_completed_count
        type: count
        relationshipField: orders
        filters:
          or:
            - field: amount
              operator: greaterThan
              value: 1000
            - field: priority
              operator: equals
              value: high
```

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                          | Status |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-COUNT-001                     | Computes count of related records                                                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-002                     | Returns zero when no records are linked                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-003                     | Auto-updates when linked records change                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-004                     | Counts records for multiple relationship fields on the same table                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-005                     | Applies conditions to filter counted records (a single flat filter; nested AND/OR is not asserted)                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-006                     | Rejects a count field when `relationshipField` does not exist in the same table                                                                    | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-007                     | Rejects a count field when `relationshipField` is not a relationship type                                                                          | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-008                     | Resolves FK column via `reciprocalField` when `foreignKey` is omitted                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-REGRESSION              | User can complete full count workflow                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-009                     | Infers the FK column when the child has exactly one relationship back to the parent (no `foreignKey`, no `reciprocalField`)                        | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-010                     | Rejects the config at validation time when the child has two relationships back to the parent, naming the candidates                               | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-011                     | Exposes a count as a JSON-serialisable scalar, a string on Postgres and a number on SQLite                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-FK-INFERENCE-REGRESSION | Developer counts linked records without declaring a `foreignKey`                                                                                   | [ ]    |
| APP-TABLES-FIELD-TYPES-COUNT-012                     | A count filtered by an `or` group counts every linked record meeting at least one condition                                                        | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-013                     | Through a many-to-many link with reciprocal fields, counts the links of each record, written from either side                                      | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-014                     | Through a many-to-many link declared on one side only, counts the links of each record                                                             | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-015                     | `sovrium seed` writes many-to-many links under a count, and the count reads them                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-016                     | Through a many-to-one link, counts the one linked record, or none                                                                                  | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-017                     | Through a one-to-one link, counts the one linked record, or none                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-018                     | A count whose filter compares to `$currentUser`, with `equals` or `notEquals`, is refused when the config is read, and the refusal names the field | ✅     |
| APP-TABLES-FIELD-TYPES-COUNT-019                     | `sovrium validate` refuses a count filtered on `$currentUser`, naming the field, and still accepts the same count filtered on a literal value      | ✅     |

> **A `one-to-many` with no `foreignKey` (COUNT-009, -010).** The engine infers
> the child's foreign key when exactly one relationship field on the child points
> back at the parent, which is the common shape. With zero or several candidates
> there is no defensible guess, so the config is refused at validation time and
> the refusal names the candidates. An explicit `foreignKey` always wins, then
> `reciprocalField`. The parent's own relationship field names the key only for a
> `many-to-one`, where it is the foreign key column.
>
> `count` and `rollup` share one resolver
> (`src/infrastructure/database/lookup/lookup-foreign-key.ts`), so the rule is
> the same for both.

### Through a many-to-many, many-to-one or one-to-one link (`-013` to `-017`)

A count reads through every relation direction a relationship field can declare, on both engines
(DEC-748): through a many-to-many link, the junction rows of each record whose related record is not
in the trash, whichever side wrote the link; through a many-to-one or one-to-one link, the one linked
record or none. Whatever `sovrium validate` accepts seeds and boots (the rollup story pins it for the
same shapes).

### A count never names its reader (`-018`, `-019`)

A count is computed once, in the table's view, and every reader reads the same value, so a filter
comparing to `$currentUser` has no reader to resolve. `sovrium validate`, and every boot, refuses any
`$currentUser` reference in the filter of a count, a rollup or a lookup, wherever it sits in the
filter tree, and names the field (DEC-847). A filter on a literal value is unaffected. A per-reader
number or list is a view filtered on `$currentUser`, which is resolved per request.

### Implementation References
