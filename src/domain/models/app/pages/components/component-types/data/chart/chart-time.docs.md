# Charts over Time and Histograms

> A `chart` whose categories are dates bucketed by hour, day, week, month, quarter or year, or ranges of a number (a histogram).

Use when the person asks: "revenue per month", "requests per hour over the last day", "show the slowest response times hour by hour", "how many orders fall in each price range".

## Operation

`add_summary` with `by` naming a date detail draws a bar per month:

```bash
sovrium op add_summary --json '{"entity": "Orders", "show": "total", "of": "Total", "by": "Ordered on"}'
```

Another interval, a line chart or a histogram has no operation yet: edit the config below.

## Config

```yaml
tables:
  - name: requests
    fields:
      - { id: 1, name: duration_ms, type: integer }
      - { id: 2, name: created_at, type: created-at }
pages:
  - name: latency
    path: /latency
    components:
      - type: chart
        chartType: line
        dataSource:
          table: requests
          filter: [{ field: created_at, operator: gte, value: '$now-24h' }] # the window
        chartAggregate:
          {
            function: p95,
            field: duration_ms,
            groupBy: created_at,
            interval: hour,
            fillEmpty: true,
          }
        xAxis: { field: created_at, format: date, scale: time } # a gap in time is a gap on the axis
        yAxis: { field: duration_ms, label: Slowest 5%, gridLines: true }
```

## Constraints on dates

- `interval` buckets a date grouping by `day`, `week`, `month`, `quarter` or `year`; a `datetime` one also by `hour` or `minute`.
- An empty bucket is skipped unless `fillEmpty: true` draws it at zero.
- A chart reads at most 500 buckets. Refused when the config is read: a window needing more. Filter a minute chart to a short window, such as `$now-1h`.
- Buckets are UTC. With `format: date`, an hour or a minute reads in the operator's time zone.

## Constraints on histograms

- `chartAggregate.bins` cuts a number field into ranges: `{ width: 50 }` gives 0–50, 50–100 and so on; `{ count: 10 }` cuts the span into ten. Empty ranges are drawn at zero.
- At most 100 bins by `count`, and 500 in all.
- Refused: `bins` with `interval`, `fillEmpty`, `limit` or `order`.
- A view-bound chart cannot use `bins`. Bind the table with a `filter` instead.

## Prove it live

Open `/latency`: a line with one point per hour of the last 24, an hour without requests drawn at zero.
