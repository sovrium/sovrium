# Data Chart — Live Refresh

> **Feature Area**: Pages - Chart Component (live refresh)
> **Schema**: none: a component bound to a table follows it for every signed-in reader ([removed keys](../../data-loading/removed-keys.md))
> **E2E Specs**: `specs/pages/data-components/data-chart/live-refresh.spec.ts`

---

## Overview

A `chart` follows its table for every signed-in reader, with no key: on a change it asks its aggregate read again.

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-LIVE-REFRESH: Live refresh

**As a** developer building a dashboard,
**I want to** have a chart follow its table,
**so that** the bars move as records are written, without the reader reloading the page.

### Configuration

```yaml
type: chart
chartType: bar
dataSource: { table: expenses }
chartAggregate: { function: count, groupBy: category }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                       | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------- | ------ |
| APP-CHART-LIVE-REFRESH-001        | A realtime chart subscribes to its table and draws a record written elsewhere, without a reload | ✅     |
| APP-CHART-LIVE-REFRESH-REGRESSION | A spend chart follows new expenses, live or on its polling interval                             | ✅     |

### Implementation References

- **Island**: `src/presentation/islands/chart/use-chart-aggregate.ts` (and `use-chart-records.ts` for a chart that still reads rows) — the page's one connection, through the hooks the grid uses (see [data-list/live-refresh.md](../data-list/live-refresh.md)). A change re-asks the same aggregate read; it never switches the chart to reading rows
- **Sharing**: one connection per page — see [live-refresh-scope.md](../data-binding/live-refresh-scope.md)
- Decision: DEC-317
