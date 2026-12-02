# Charts

> The `chart` component: eight chart types over an aggregate of records, with series, axes, a legend and a tooltip.

A `chart` groups records, totals each group and plots the result. `chartType` picks `bar`, `line`, `area`, `pie`, `donut`, `scatter`, `radar` or `radial`. Reference: shadcn/ui Chart.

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
      - type: chart
        chartType: bar
        dataSource: { table: orders }
        chartAggregate: { function: sum, field: total, groupBy: created_at, interval: month }
        xAxis: { field: created_at, label: Month, format: date }
        yAxis: { field: total, label: Revenue, format: currency, gridLines: true }
        series: [{ field: total, label: Revenue, color: primary }]
        legend: { position: bottom, visible: true }
```

A `currency` axis writes its ticks in the field's currency, in compact form (`€3.5K`). A month reads as its short name, with the year once the axis spans two years.

## Grouping and totals

`chartAggregate.groupBy` names the field whose values are the chart's categories. It is required. `function` is `count`, `sum`, `avg`, `min`, `max`, `countDistinct`, `countEmpty` or a percentile (`p50`, `p75`, `p90`, `p95`, `p99`). Every function but `count` needs a `field`.

```yaml
- type: chart
  chartType: donut
  dataSource: { table: tickets }
  chartAggregate:
    function: count
    groupBy: category
    limit: 5 # the five largest, then one "Other" slice
    otherLabel: Everything else
    order: value-desc
```

`order` is `option` (the field's declared options), `label`, `value-asc` or `value-desc`. Left out, a select or status field follows its options, a pie or donut runs largest first, and anything else sorts by name.

:::details How grouping reads your data

- A select-field grouping paints each bar or slice in its option's colour.
- A `user` or relationship grouping is named by the linked label.
- Under `chartAggregate`, one `series` names and colours the aggregate. A second entry is refused at boot; remove it.
- A view-bound chart cannot use `bins`, `countDistinct` or `countEmpty`. Bind the table with a `filter` instead.
- A percentile is interpolated between the two values around its rank, the same on SQLite and PostgreSQL.

:::

## Over time

`interval` buckets a date grouping by `day`, `week`, `month`, `quarter` or `year`, and a `datetime` one also by `hour` or `minute`. An empty bucket is skipped unless `fillEmpty: true` draws it at zero.

```yaml
- type: chart
  chartType: line
  dataSource:
    table: requests
    filter: { field: created_at, operator: gte, value: '$now-24h' } # the window
  chartAggregate:
    { function: p95, field: duration_ms, groupBy: created_at, interval: hour, fillEmpty: true }
  xAxis: { field: created_at, format: date, scale: time } # a gap in time is a gap on the axis
```

:::details Time limits

- A chart reads at most 500 buckets. A window needing more is refused when the config is read. Filter a minute chart to a short window, such as `$now-1h`.
- Buckets are UTC. With `format: date`, an hour or a minute reads in the operator's time zone.

:::

## Histograms

`chartAggregate.bins` cuts a number field into ranges: `{ width: 50 }` gives 0–50, 50–100 and so on, and `{ count: 10 }` cuts the span into ten. Empty ranges are drawn at zero.

:::details Bin limits

- At most 100 bins by `count`, and 500 in all.
- `bins` cannot be combined with `interval`, `fillEmpty`, `limit` or `order`.

:::

## Series, legend and tooltip

A `series` entry takes `field`, `label`, `color` (a theme colour, a raw value or `{ light, dark }`), `icon`, a `stack` group and `fillOpacity`. A chart with `chartAggregate` and no `series` takes its colour from `chartAggregate.color`.

`legend.position` is `top`, `bottom`, `left`, `right` or `none`. Prefer `top` or `bottom` in a narrow column, since a side legend takes width from the plot. The `tooltip` lists each series beside a `dot`, `line` or `dashed` indicator. Its `format` template reads `{label}` and `{value}`. `dataLabels: false` stops a pie or donut from labelling its slices.

## Size and strips

A chart fills its container's width and derives its height from it. Put two charts in a two-column `grid` to make each shorter. `height` fixes it in pixels.

```yaml
- type: chart
  chartType: bar
  chartVariant: strip # marks only: no axis, grid line or legend
  height: 32
  dataSource: { table: checks }
  xAxis: { field: checked_at }
  yAxis: { field: latency_ms }
  barColor: [{ when: { field: ok, eq: false }, tone: error }] # failed checks in red
```

`emptyMessage` replaces the empty chart's words. `emptyState` gives the empty chart a `name`, a `title` and a `description` instead.

<!-- sovrium:options type:chart depth=3 -->
