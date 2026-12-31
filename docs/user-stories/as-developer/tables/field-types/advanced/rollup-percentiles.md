# Rollup Percentiles

> **Feature Area**: Tables - Field Types (Advanced)
> **Schema**: `src/domain/models/app/tables/fields/field-types/relational/rollup-field.ts`
> **E2E Specs**: none yet (planned)
> **Status**: `[ ]` Not Started

---

## Context

**The need.** A performance list is a `table` with one row per route, and its reader wants each route's median and p95 duration in the row. A running mean kept by the app fits there; the median and p95 need the route's own page.

**What a table offers.**

- A `rollup` field already IS "an aggregate of another table, per row": it follows a `relationshipField`, aggregates one field of the related rows, and accepts `filters` applied before aggregating (`rollup-field.ts`). It is computed in the table's read view, so it sorts and filters in a grid like any column.
- Its vocabulary is `SUM`, `COUNT`, `AVG`, `MIN`, `MAX`, `COUNTA`, `COUNTALL`, `ARRAYUNIQUE` (`ROLLUP_AGGREGATION_VOCABULARY`, `closed-vocabulary.ts`). No percentile.
- Percentiles exist elsewhere: the aggregate read, `chartAggregate` and `kpiAggregate` take `p50`, `p75`, `p90`, `p95`, `p99`, interpolated linearly and identical on SQLite and PostgreSQL (`AggregatePercentileFunctionSchema`, `aggregate-percentile-service.ts`, story `records-api/aggregate-percentiles.md`).
- A `lookup` copies values; it does not reduce them. `chartAggregate` draws one figure per group in a chart, not a column of a grid.
- The rollup's `filters` are static view filters. They cannot name a moving window (`$now-24h`), as page filters can.

**What this story adds.** Two words in two existing vocabularies, not a new column kind:

1. the five percentile functions in the rollup vocabulary, with the aggregate read's definition (continuous, linear interpolation, empty values unranked, no value over no rows);
2. a relative instant (`$now-1h`, `$now-24h`, `$now-7d`) as a value in a rollup's `filters`, so "p95 over the last day" is a column rather than a lifetime figure.

**What stays out.** A rollup cannot follow the page's period picker (`$window`): it is part of the table, not of a page. A grid whose percentile must follow the reader's chosen period needs a page-level aggregate column, which is a new column kind and out of scope.

**Shape.** `rollup` is extended rather than a column kind added, and the aggregate read's five names and definition are reused, so one figure means the same thing in a chart, a KPI and a grid.

---

## US-TABLES-FIELD-TYPES-ADVANCED-ROLLUP-PERCENTILES: A rollup reports a percentile of related rows over a recent window

**As a** developer who lists groups of measurements in a grid — routes and their durations, products and their delivery times,
**I want to** declare a rollup that reports the median or the 95th percentile of the related rows, optionally over the last hour, day or week,
**so that** each row shows the figure that describes its slow tail, sortable like any column, without a page per row.

### Proposed configuration

```text
# Proposed shape: not valid configuration until this story ships.
- name: p95_24h
  type: rollup
  relationshipField: transactions
  relatedField: duration_ms
  aggregation: P95
  filters:
    - { field: received_at, operator: greaterThan, value: $now-24h }
```

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                                | Status |
| --------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| _planned_ | A `P50` or `P95` rollup over a number field gives each row the figure the aggregate read gives for the same related rows | [ ]    |
| _planned_ | The figure is the same on SQLite and on PostgreSQL for the same rows                                                     | [ ]    |
| _planned_ | A row with no related value reads empty, and empty values are not ranked                                                 | [ ]    |
| _planned_ | A percentile rollup over a field that is not a number is refused at boot, naming the field                               | [ ]    |
| _planned_ | A rollup filtered on `$now-24h` counts only the related rows of the last day, and a row ages out without being rewritten | [ ]    |
| _planned_ | A grid sorts its rows by a percentile rollup column                                                                      | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/relational/rollup-field.ts` (`aggregation`, `filters`)
- **Vocabulary**: `src/domain/models/app/tables/closed-vocabulary.ts` (`ROLLUP_AGGREGATION_VOCABULARY`)
- **Percentile definition to reuse**: `src/domain/models/app/tables/aggregate-percentile-service.ts`, `src/domain/models/app/pages/components/shared-schemas.ts` (`AggregatePercentileFunctionSchema`)
- **Relative instants to reuse**: `src/domain/models/app/pages/components/relative-date-filter.ts`
- **Where a rollup is computed**: the table read view (`src/infrastructure/database/lookup/lookup-view-generators.ts`, `lookup-view-helpers.ts`); a percentile there needs window functions per related key on SQLite, and a view cannot hold `$now`
