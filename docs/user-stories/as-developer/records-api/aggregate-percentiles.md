# Aggregate Percentiles and Sub-Day Buckets

> **Feature Area**: Records API - Aggregate read (percentiles, minute and hour buckets)
> **Schema**: `src/domain/models/api/tables/aggregate.ts`, `src/domain/models/api/tables/tables.ts`
> **API Routes**: `GET /api/tables/:tableId/aggregate`
> **E2E Specs**: `specs/records-api/aggregate-percentiles.spec.ts`

---

### Overview

An operations dashboard asks two questions of the aggregate read:

- **"How slow is the slow tail?"** An average hides it: a route answering
  ninety-five requests in 40 ms and five in 4 s averages 238 ms, a figure no
  request took. Performance tools report the 50th and the 95th percentile for
  that reason, so the read has five percentile functions beside `avg`.
- **"What happened in the last hour, minute by minute?"** The read has two
  sub-day intervals, `hour` and `minute`, beside `day`.

The chart and the KPI tile read the same answer
(`US-PAGES-DATA-COMPONENTS-DATA-CHART-PERCENTILES`,
`US-PAGES-DATA-COMPONENTS-DATA-KPI-PERCENTILE`), and a filter can name an
instant relative to the request (`$now-1h`, in
`US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-DATE-FILTER`).

---

## US-RECORDS-API-AGGREGATE-PERCENTILES: Aggregate percentiles and sub-day buckets

**As a** developer building an operations dashboard on the records API,
**I want to** ask the aggregate read for the 50th and 95th percentile of a duration, per group, and to bucket a timestamp by hour or by minute,
**so that** a performance page shows the slow tail of each route and an uptime page draws response time over the last hour, from one bounded read each.

### Configuration

```yaml
tables:
  - id: 1
    name: transactions
    fields:
      - { id: 1, name: route, type: single-line-text }
      - { id: 2, name: duration_ms, type: decimal }
      - { id: 3, name: received_at, type: datetime }
```

```http
GET /api/tables/transactions/aggregate?groupBy=route&aggregate=duration_ms:count,duration_ms:avg,duration_ms:p50,duration_ms:p95
GET /api/tables/transactions/aggregate?groupBy=received_at&interval=minute&aggregate=duration_ms:avg&filter={"and":[{"field":"received_at","operator":"gte","value":"$now-1h"}]}
```

### The answer's shape

- `aggregate` has five percentile functions, `p50`, `p75`, `p90`, `p95` and `p99`, in the
  same `field:function` grammar (`duration_ms:p95`) and in the JSON form
  (`{"p95":["duration_ms"]}`). The answer carries them under keys of the same
  name (`aggregations.p95`), flat for one field and per field for several,
  exactly as `sum` and `avg` are, at the top level and in every group.
- A percentile is **continuous**: it interpolates linearly between the two
  values that surround its rank, `(n − 1) × p ÷ 100` counted from zero in
  ascending order — PostgreSQL's `percentile_cont`, a spreadsheet's
  `PERCENTILE.INC`. Both dialects answer the same figure. Empty values are not
  ranked; over no values the percentile is `null`.
- `interval` takes `hour` and `minute`, on a `datetime` field only. Buckets are
  UTC, like a `day` bucket, and each group is named by the bucket's first
  instant as an ISO 8601 timestamp (`2026-10-09T14:00:00.000Z`). A bucket that
  holds no record is absent, as a day that holds none is.
- The 500-group cap stays: a minute series over more than 500 minutes is refused
  with a `400`, so a minute chart is read over a bounded window (`$now-6h` is
  360 buckets).

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                       | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-RECORDS-AGGREGATE-PERCENTILES-001        | The aggregate read answers p50, p75, p90, p95 and p99 of a number field, each interpolated between the two nearest values, the same on SQLite and on PostgreSQL | ✅     |
| API-RECORDS-AGGREGATE-PERCENTILES-002        | With groupBy, every group answers its own count, average, p50 and p95 beside the figures of the whole read                                                      | ✅     |
| API-RECORDS-AGGREGATE-PERCENTILES-003        | An hour or minute interval on a datetime field groups by UTC hour or minute and names each group by its first instant, on SQLite and on PostgreSQL              | ✅     |
| API-RECORDS-AGGREGATE-PERCENTILES-004        | An hour or minute interval on a date field answers 400                                                                                                          | ✅     |
| API-RECORDS-AGGREGATE-PERCENTILES-005        | A minute series wider than 500 buckets answers 400 rather than a partial series, and the same series narrowed to 500 minutes answers every bucket               | ✅     |
| API-RECORDS-AGGREGATE-PERCENTILES-006        | A percentile outside p50, p75, p90, p95 and p99, or one over a field that holds no number, answers 400 naming it                                                | ✅     |
| API-RECORDS-AGGREGATE-PERCENTILES-REGRESSION | An operator reads latency percentiles per route and a response-time series per minute                                                                           | ✅     |

### Implementation Notes

- **Why five percentiles and not any N.** The functions are a closed list the
  grammar, the answer's keys and the published reference can all name; a free
  `percentile: N` would need a second parameter beside every function, answer
  keys nobody can enumerate, and a cross-field rule on every binding. p50, p75,
  p90, p95 and p99 are the set performance tools report.
- **Why interpolated on both dialects.** Nearest-rank is cheaper on SQLite, but
  it answers a different figure than PostgreSQL's `percentile_cont` on most
  data (over the latencies 1 to 100 ms, the p95 is 95.05 interpolated and 95 by
  nearest rank), and a dashboard that changes its number when the database
  changes is wrong on one of them. SQLite computes it with window functions over
  the filtered relation (`ROW_NUMBER()` and `COUNT(*)` partitioned by group,
  then the two ranks around `(n − 1) × p ÷ 100`).
- **Why UTC buckets.** A `day` bucket is a UTC day on both dialects
  (`date_trunc` under the UTC session, SQLite's `date()`); an hour in another
  zone would make the two disagree on the day boundary.
- **An unknown function is dropped, except a percentile.** The shortcut
  grammar discards an entry it does not know (`?aggregate=sum:amount` answers
  without a sum). An entry whose function is `p` and digits but not one of the
  five (`p97`, `p999`) is refused with a `400` naming the five instead, because
  dropping it would answer a chart with no figure and no reason.
- **Relative instants.** Covered by the data-binding story:
  `$now`, `$now±Nm`, `$now±Nh`, `$now±Nd`, `$now±Nw`, resolved per request and
  accepted in `?filter=` here as on a page.

### Implementation References

- **Wire contract**: `aggregateRecordsQuerySchema.interval` takes `hour` and `minute`; `aggregationsSchema` (`src/domain/models/api/tables/tables.ts`) carries `p50`, `p75`, `p90`, `p95` and `p99`
- **Percentile figure**: `src/domain/models/app/tables/aggregate-percentile-service.ts` (the five names, the `p`-digits refusal message, and the interpolation over a ranked list)
- **Grammar**: `src/presentation/api/tables/param-parsers.ts` (`AGGREGATE_OPS`, the JSON form) and the number-field check in `src/presentation/api/tables/field-permission-validation.ts`
- **Statements**: `src/infrastructure/database/table-queries/query-helpers/percentile-selects.ts` (`buildPercentileSelects` / `parsePercentileResult`, the ranked relation on both dialects), called from `src/infrastructure/database/table-queries/crud/crud-read.ts` and `src/infrastructure/database/table-queries/crud/crud-group.ts`; `pgBucket` / `sqliteBucket` in `crud-group.ts` take `hour` and `minute`
- **Route**: `INTERVALS` and `SUB_DAY_INTERVALS` in `src/presentation/api/tables/aggregate-handlers.ts`, with `hour` and `minute` accepted on a `datetime` field only
- **Chart and KPI**: `src/presentation/islands/chart/chart-aggregate.ts` (`bucketDate` for UTC hours and minutes) and `src/presentation/islands/chart/use-chart-aggregate.ts`; `src/presentation/islands/kpi/kpi-compute.ts` (`computeSparklineSeries` honouring `interval`) and `src/presentation/islands/kpi/use-kpi-aggregate.ts`; `src/presentation/render/props/resolve-chart-field-context.ts`
- **Relative instants**: `src/domain/models/app/pages/components/relative-date-filter.ts`, resolved by `src/presentation/render/resolve/current-user-filter-pass.ts` on a page and `src/presentation/api/tables/list-records-filter.ts` in `?filter=`
- **Decision**: DEC-463

---

### Regression Tests

| Spec ID                                        | Workflow                                                                              | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- | ------ |
| `API-RECORDS-AGGREGATE-PERCENTILES-REGRESSION` | An operator reads latency percentiles per route and a response-time series per minute | ✅     |

---

### Coverage Summary

| User Story                           | Title                                     | Spec Count           | Status   |
| ------------------------------------ | ----------------------------------------- | -------------------- | -------- |
| US-RECORDS-API-AGGREGATE-PERCENTILES | Aggregate percentiles and sub-day buckets | 6                    | Complete |
| **Total**                            |                                           | **6 + 1 regression** |          |
