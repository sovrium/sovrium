# Record Action: Aggregate

> **Feature Area**: Automations - Record Action - Aggregate
> **Schema**: `src/domain/models/app/automations/actions/record/aggregate.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-AGGREGATE: Aggregate Records in the Database

**As a** developer,
**I want to** compute counts, sums, averages, extremes and percentiles over the records a filter matches, optionally per group, from an automation step,
**so that** a rollup or a report asks the database for the figures in one statement instead of pulling every row into a code step and sorting it on the server's event loop.

### Beside the neighbouring mechanisms

| Existing mechanism                   | Why it does not answer a figure cheaply                                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `record/list` + `code/runTypescript` | Pulls every matching row (up to 10,000 per page) into the step and sorts it in JavaScript, on the server's main thread.                       |
| `data/aggregate`                     | Reduces an array already in memory, so the rows still have to be pulled first; no percentiles.                                                |
| `GET /api/tables/:table/aggregate`   | Computes exactly these figures in the database, with `groupBy` — but over HTTP, so an automation would need a stored key to call its own app. |

### Comparable products

| Product      | Aggregate inside a workflow                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------- |
| **n8n**      | "Summarize" node: count, sum, average, min, max per group — over items already fetched, in memory. |
| **Airtable** | Rollups and summary bar in views; an automation reads them through a script.                       |
| **Retool**   | Aggregates written as SQL in a query resource.                                                     |

None computes percentiles in the database from a workflow step without SQL. The step reuses the records API's aggregate read, so a figure means one thing on both roads.

### Configuration

```yaml
automations:
  - name: performance-rollup
    trigger:
      type: cron
      expression: '*/15 * * * *'
    actions:
      - name: rollup
        type: record
        operator: aggregate
        props:
          table: transactions
          filter:
            conditions:
              - field: received_at
                operator: greaterThanOrEqual
                value: '{{steps.since.result}}'
          groupBy: name
          aggregations:
            - { field: duration_ms, op: count }
            - { field: duration_ms, op: p95 }
```

### Behaviour

- **One statement.** The figures are computed by the database, as the records API's aggregate read computes them: whatever the table holds, the step reads one row without `groupBy` and one row per group with it.
- **Operations.** `count`, `sum`, `avg`, `min`, `max`, and the continuous percentiles `p50`, `p75`, `p90`, `p95`, `p99` (interpolated between neighbouring values, as `PERCENTILE.INC`; over 10, 20, … 100 the p95 is 95.5). `count` counts the records of the row; its `field` only names the figure.
- **Output.** `{ rows }`. Each row holds `count` (its records), the group's value under the `groupBy` field's name, and each figure under `<field>_<op>`. Over no matching record a figure is `null`, never `0`, and `count` is `0`. Groups come in the order of their values.
- **Group limit.** A grouping with more groups than the records API's aggregate read answers (500) fails the step naming the limit; it never returns a truncated list that would read as complete.
- **Reader.** The step reads as `record/list` reads: the same `filter` grammar, the same reader (the app for a triggered run, the person for a run started by hand), and a figure only ever describes rows that reader could list.
- **Checked at load.** An aggregation naming a field the table does not have, or a `sum`, `avg` or percentile over a field that is not a number, is refused when the configuration is read, naming the field. `count`, `min` and `max` apply to any field.
- **No key collision.** A row holds the group value under the `groupBy` field's own name beside `count` and the `<field>_<op>` figures, so a `groupBy` field named `count`, or named like one of the step's figures (`amount_sum` beside a `sum` of `amount`), would overwrite one value with the other. Such a step is refused when the configuration is read, naming the automation, the step and the field (DEC-894); the remedy is to group by a field with another name.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                       | Status |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-AGGREGATE-001        | A grouped aggregate over a filter returns one row per group with its count and each figure under `<field>_<op>`, percentiles interpolated as the records API computes them                                                                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AGGREGATE-002        | Without `groupBy` the step returns exactly one row, and over no matching record its count is 0 and every other figure null                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AGGREGATE-003        | A grouping with more groups than the records API aggregate read allows fails the step naming the limit, rather than returning a truncated list                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AGGREGATE-004        | The configuration is refused when an aggregation names a field the table does not have, or computes a sum, an average or a percentile over a field that is not a number                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AGGREGATE-005        | The configuration is refused when the `groupBy` field is named `count` or like one of the step's figures (`<field>_<op>`), naming the automation, the step and the field, since the group value and the figure would share one key in every row | ✅     |
| APP-AUTOMATION-ACTION-RECORD-AGGREGATE-REGRESSION | A monitoring rollup reads per-route counts and percentiles in one statement                                                                                                                                                                     | ✅     |

### Out of Scope

- **Grouping by several fields at once** — the records API groups by one field, and so does the step.
- **The same operation from a code step** (`context.actions.record.aggregate`).
- **Time buckets** (`interval`) on a date `groupBy` — the records API has them; the step does not.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/aggregate.ts`
- **Index**: `src/domain/models/app/automations/actions/record/index.ts`
- **Computation reused**: `src/application/use-cases/tables/aggregate-records-program.ts` (the records API's aggregate read, over `computeAggregations` in `src/infrastructure/database/table-queries/crud/crud-read.ts` and the grouping in `src/application/use-cases/tables/record-groups.ts`)
- **E2E Spec**: `specs/automations/actions/record/aggregate.spec.ts`
- **Decision**: DEC-876 and DEC-894 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                              | Title                             | Spec Count | Status   |
| --------------------------------------- | --------------------------------- | ---------- | -------- |
| US-AUTOMATIONS-ACTIONS-RECORD-AGGREGATE | Aggregate Records in the Database | 5          | Complete |
| **Total**                               |                                   | **5**      |          |
