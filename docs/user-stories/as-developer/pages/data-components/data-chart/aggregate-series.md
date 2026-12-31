# Chart Aggregate Series

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts`
> **E2E Specs**: none yet (planned)
> **Status**: `[ ]` Not Started — planned.

---

## Context

**The need.** A performance page shows the median and the p95 response time of one route per hour. Drawn on one chart, the gap between them — how slow the slow tail is — reads at a glance. Two charts side by side, one per function, each have their own y-axis scale, which makes the two lines impossible to compare.

**What exists.**

- `chartAggregate` takes one `function` (`count`, `sum`, `avg`, `min`, `max`, `p50` … `p99`), one `field`, one `groupBy` and an `interval` down to `minute` (`chart/aggregate.ts`).
- Under `chartAggregate`, `series` may hold one entry, which only styles the one value; a second entry is refused at boot (`aggregate-series-validation.ts`).
- Without `chartAggregate`, `series[]` plots several fields of the rows as they are: no aggregation, no bucket.
- The aggregate read answers several functions of several fields in one request (`duration_ms:p50,duration_ms:p95`, story `records-api/aggregate-percentiles.md`).

**The irreducible gap.** Under `chartAggregate`, a `series` entry may name its own `function` (and `field`), sharing the chart's `groupBy`, `interval` and filters. One request, one x-axis, one y-axis, several lines. The existing one-entry rule becomes "each entry beyond the first names a function".

**Rejected alternatives.**

- `chartAggregate` as an array: two group-bys on one axis is a different chart, and the boot rule would have to forbid it at once.
- Two charts with a shared y-axis domain: it keeps two pictures for one comparison.

**Decision.** Extend the existing `series[]` entry with an optional `function` and `field` that are read only under `chartAggregate`; an entry without them keeps its meaning (it styles the chart's own aggregated value).

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-AGGREGATE-SERIES: An aggregate chart draws several functions on one axis

**As a** developer charting a measurement over time,
**I want to** draw two or three aggregates of the same rows — the median and the 95th percentile, the average and the maximum — as lines on one chart,
**so that** my readers compare them against one scale instead of two charts side by side.

### Proposed configuration

```text
# Proposed shape — not valid configuration until this story ships.
- type: chart
  chartType: line
  dataSource: { table: transactions }
  chartAggregate: { function: p50, field: duration_ms, groupBy: received_at, interval: hour }
  series:
    - { label: Median, color: primary }
    - { label: p95, function: p95, field: duration_ms, color: warning }
```

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                   | Status |
| --------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | An aggregate chart whose second series names `p95` draws a median line and a p95 line over the same buckets | [ ]    |
| _planned_ | Both lines share one y-axis scale and one legend naming each series                                         | [ ]    |
| _planned_ | The page reads both figures in one aggregate request                                                        | [ ]    |
| _planned_ | A second series that names no function is still refused at boot, naming `series` and `chartAggregate`       | [ ]    |
| _planned_ | Each line takes the colour and label of its own entry, and the first entry styles the chart's own aggregate | [ ]    |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts` (`ChartAggregateSchema`)
- **Series entry**: `src/domain/models/app/pages/components/component-types/data/chart/series/series.ts`
- **The boot rule that relaxes**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate-series-validation.ts`
