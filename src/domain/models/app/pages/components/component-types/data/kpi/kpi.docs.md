# KPI Cards

> The `kpi` component: a single summary metric, with an optional comparison, sparkline and thresholds.

A `kpi` card states one number: a count, a sum or an average over the records its `dataSource` binds. The server computes it over every matching record. Reference: shadcn/ui Card.

```yaml
tables:
  - name: orders
    fields:
      - { name: total, type: currency, currency: EUR }
      - { name: created_at, type: created-at }
pages:
  - name: Revenue
    path: /revenue
    components:
      - type: kpi
        label: Revenue this month
        icon: banknote
        dataSource: { table: orders }
        kpiAggregate: { function: sum, field: total }
        kpiFormat: { type: currency, options: { currency: EUR } }
        trend: { comparisonPeriod: previousMonth, direction: up, changePercent: 12.4, color: green }
        sparkline: { field: total, groupBy: created_at, interval: day, days: 30 }
```

`description` adds a line under the figure. `thresholds` recolour the card once the figure crosses a value, in `red`, `green`, `yellow`, `blue` or `gray`.

## The figure

`kpiAggregate.function` is `count`, `sum`, `avg`, `min`, `max`, `ratio`, `countDistinct`, `countEmpty` or a percentile (`p50`, `p75`, `p90`, `p95`, `p99`). Every function but `count` and `ratio` needs a `field`.

`kpiFormat.type` is `number`, `currency`, `percentage`, `compact`, `bytes` or `duration`, written in the page language. A `currency` figure keeps the field's precision.

```yaml
- type: kpi
  label: Average response
  dataSource: { table: requests }
  kpiAggregate: { function: avg, field: duration_ms }
  kpiFormat: { type: number, options: { maximumFractionDigits: '1' } } # 493.875 reads 493.9
```

:::details When the figure is a dash or refused

- An `avg` or a percentile over no value shows a dash, not `0`. A `sum` or a `count` of nothing is `0`.
- A view-bound KPI cannot use `countDistinct` or `countEmpty`. Bind the table with a `filter` instead.
- `duration` reads milliseconds. Add `options: { unit: s }` for seconds.
- A field that declares its own `thousandsSeparator` keeps it on every page.

:::

## A rate

`function: ratio` shows two counts as one percentage: replies over conversations, meetings over calls. `numerator` and `denominator` each take a `filter`, applied on top of the card's `dataSource.filter`.

```yaml
- type: kpi
  label: LinkedIn reply rate
  dataSource:
    table: conversations
    filter:
      - { field: channel, operator: eq, value: linkedin }
  kpiAggregate:
    function: ratio
    numerator:
      filter:
        - { field: status, operator: eq, value: replied }
    denominator:
      filter:
        - { field: status, operator: isNotEmpty }
    caption: '{numerator} replied out of {denominator} contacted'
  kpiFormat: { type: percentage }
```

The footer reads `3 / 8` unless you set a `caption`. `caption: false` removes it.

:::details When a ratio is refused or empty

- `numerator`, `denominator` and `caption` are refused with any function but `ratio`. A `ratio` needs both sides.
- An empty denominator shows a dash over `0 / 0`, not `0%`.
- `ratio` is for KPI cards only. A chart or a table summary cannot use it.

:::

## Trend and sparkline

`trend` needs `comparisonPeriod`, `direction` (`up`, `down` or `flat`) and `changePercent`. `color` paints the arrow, and you choose it: revenue up is green, churn up is red.

`sparkline` needs `field`, `groupBy`, `interval` (`minute`, `hour`, `day`, `week` or `month`) and `days`. `interval: hour` with `days: 1` draws the last 24 hours.

## Size and tone

`size` sets the figure's size per breakpoint (`sm`, `md` or `lg`). `tone` gives it a fixed colour (`success`, `warning`, `error` or `muted`). A matching threshold wins over the tone.

```yaml
- type: kpi
  label: Open incidents
  dataSource: { table: incidents }
  kpiAggregate: { function: count }
  size: { mobile: sm, md: md }
  tone: warning
```

## A figure from a system read

`dataSource.system` reads the figure from a platform endpoint at `valuePath`, once when the page opens. A `pollIntervalMs` (1,000 to 300,000) reads it again on that interval while the tab is visible.

```yaml
- type: kpi
  label: Failures (24h)
  dataSource:
    system:
      endpoint: /api/admin/automations/overview
      valuePath: totals.failures_24h
      pollIntervalMs: 15000
```

:::details When a poll fails

- A failed poll keeps the last figure on screen.
- Cards polling one endpoint with the same `query` and interval share one request.

:::

<!-- sovrium:options type:kpi depth=3 -->
