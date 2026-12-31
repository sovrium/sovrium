# Aggregate Read

> Figures without rows for a dashboard: totals, groups, percentiles, time buckets, number ranges and ratios over every matching record.

Use when the person asks: "total deal value per source", "revenue per month", "95th percentile of response time", "what share of leads converted".

## Operation

`GET /api/tables/:tableId/aggregate`. It takes the records list's `filter`, `q` and `aggregate`; `view=<id>` computes over one view, its filters and read rules first. `aggregations` always carries `count`; each group carries its own.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/deals/aggregate?groupBy=source&aggregate=value:sum"
curl -b cookies.txt "http://localhost:3000/api/tables/deals/aggregate?groupBy=closed_on&interval=month&aggregate=value:sum"
curl -b cookies.txt "http://localhost:3000/api/tables/requests/aggregate?aggregate=duration_ms:p95"
```

## Constraints on figures

- `p50`, `p75`, `p90`, `p95` and `p99` take a number field and come back under their own key (`aggregations.p95`). Another percentile (`p97`) answers `400`. Percentiles interpolate between the two values around the rank; empty values are skipped, and over none the answer is `null`.
- `countDistinct` and `countEmpty` count different values and empty ones; without a field `400`; over no records both are `0`.
- `numerator` and `denominator`, each a filter in the list grammar, add `ratio: { numerator, denominator, percent }`. One without the other answers `400`. `percent` is `null` when nothing matches the denominator.
- A field you may not read, or one the table lacks, in `aggregate`, `groupBy` or `filter`, answers `404`.
- An empty value groups as `''`. The read counts against the same per-minute read budget as the records list.

## Constraints on buckets and ranges

- `interval` buckets a `date` or `datetime` by `day`, `week` (from Monday), `month`, `quarter` or `year`; a `datetime` also by `hour` or `minute`. On a field that is not a date, `400`; `hour` and `minute` on a `date` too.
- Buckets are UTC, named by their first day or instant; an empty bucket is not listed.
- `binWidth=50` cuts ranges aligned on multiples of 50; `binCount=4` cuts the span into four. Every range is listed, empty ones with `count` 0, named by their lower bound; records without a value form a group named `null`. The answer gains `bins: { start, width, count }`.
- Send one of `binWidth`, `binCount` or `interval`. A field with no number, a `binCount` over 100, or more than 500 ranges answers `400`.
- More than 500 groups answers `400`: group by a field with fewer values, or narrow the filter. A `minute` series covers at most 500 minutes; filter it to a window such as `$now-6h`.

## Prove it live

The first call answers one group per source, each with `aggregations.sum`, and the top-level `aggregations.count` equals the table's matching rows.

<!-- sovrium:options aggregateRecordsQuerySchema -->

<!-- sovrium:options aggregateRecordsResponseSchema -->
