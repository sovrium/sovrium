# Grouping and Saved Views

> Three ways to get more out of one list request: summarise it, reuse a stored configuration, and reach rows that have been deleted.

## Grouping and aggregation

`groupBy` splits the list by a field's value, outermost first. `aggregate` adds figures, each written `field:function` with `sum`, `count`, `avg`, `min` or `max`.

```
GET /api/tables/orders/records?groupBy=region,status&aggregate=amount:sum
```

`groups` is a flat array, every level-1 group first, then every level-2 group. `path` holds the value at each level, so two regions' `shipped` groups stay apart. The overall figures sit at the top level:

```json
{
  "groups": [
    { "name": "EMEA", "path": ["EMEA"], "count": 42 },
    { "name": "shipped", "path": ["EMEA", "shipped"], "count": 30 },
    { "name": "pending", "path": ["EMEA", "pending"], "count": 12 }
  ],
  "aggregations": { "sum": { "amount": 7400 } }
}
```

To build a tree, match each group to its parent on `path.slice(0, -1)`. The figures cover the whole filtered result, not the page, and groups come in the order the sort first meets them.

:::details Aggregate mistakes and refusals

- `?aggregate=sum:amount` (function first) is silently dropped: the answer is `200` with no aggregation. Write `amount:sum`. A JSON form also works: `?aggregate={"count":true,"sum":["amount"]}`.
- `sum` and `avg` take numbers; `min` and `max` numbers or dates (a date answers `2026-10-02`, a datetime the full timestamp). Any other field answers `400` naming it, a lookup through a link to many included. Use a `rollup` for linked records.
- Over no values, `min`, `max`, `sum` and `avg` answer `null`; `count` answers `0`.
- A `groupBy` or `aggregate` field you may not read, or one the table lacks, answers `404`.
- Cost grows with the number of distinct values, not the table size. Group by fields with a handful of values.

:::

## The aggregate read

For figures without rows, such as a dashboard card, ask the table's aggregate read. It takes the records list's `filter`, `q` and `aggregate`, and answers over every matching record.

```
GET /api/tables/deals/aggregate?groupBy=source&aggregate=value:sum
```

```json
{
  "aggregations": { "count": 250, "sum": 1375000 },
  "groups": [
    {
      "name": "Inbound",
      "path": ["Inbound"],
      "count": 100,
      "aggregations": { "count": 100, "sum": 600000 }
    },
    {
      "name": "Outbound",
      "path": ["Outbound"],
      "count": 100,
      "aggregations": { "count": 100, "sum": 500000 }
    },
    {
      "name": "Partner referral",
      "path": ["Partner referral"],
      "count": 50,
      "aggregations": { "count": 50, "sum": 275000 }
    }
  ]
}
```

`aggregations` always carries `count`. `view=<id>` computes over one view, applying its filters and read rules first.

### Percentiles and distinct counts

`p50`, `p75`, `p90`, `p95` and `p99` take a number field and come back under their own key, such as `aggregations.p95`. `countDistinct` and `countEmpty` count different values and empty ones.

```
GET /api/tables/requests/aggregate?aggregate=duration_ms:p95
```

### Time buckets and number ranges

`interval` buckets a `date` or `datetime` by `day`, `week` (from Monday), `month`, `quarter` or `year`, and a `datetime` also by `hour` or `minute`. `binWidth` or `binCount` groups a number field by ranges.

```
GET /api/tables/deals/aggregate?groupBy=closed_on&interval=month&aggregate=value:sum
GET /api/tables/deals/aggregate?groupBy=value&binWidth=5000
```

### Ratios

`numerator` and `denominator`, each a filter in the same grammar, add `ratio: { numerator, denominator, percent }`.

<!-- sovrium:options aggregateRecordsQuerySchema -->

<!-- sovrium:options aggregateRecordsResponseSchema -->

:::details Aggregate read limits and refusals

- More than 500 groups answers `400`: group by a field with fewer values, or narrow the filter. A `minute` series covers at most 500 minutes; filter it to a window such as `$now-6h`.
- A field you may not read, or one the table lacks, in `aggregate`, `groupBy` or `filter`, answers `404`.
- A percentile other than the five (`p97`) answers `400`. Percentiles interpolate between the two values around the rank; empty values are skipped, and over none the answer is `null`.
- `countDistinct` or `countEmpty` without a field answers `400`. Over no records both are `0`.
- `interval` on a field that is not a date answers `400`; `hour` and `minute` on a `date` too. Buckets are UTC, named by their first day or instant, and an empty bucket is not listed.
- `binWidth=50` cuts ranges aligned on multiples of 50; `binCount=4` cuts the span into four. Every range is listed, empty ones with `count` 0, named by their lower bound; records without a value form a group named `null`. The answer gains `bins: { start, width, count }`.
- Send one of `binWidth`, `binCount` or `interval`. A field with no number, a `binCount` over 100, or more than 500 ranges answers `400`.
- `numerator` without `denominator`, or the reverse, answers `400`. `percent` is `null` when nothing matches the denominator.
- An empty value groups as `''`. The read counts against the same per-minute read budget as the records list.

:::

## Saved views

`?view=` applies a view's stored filters and sorts, by id or name.

```
GET /api/tables/tasks/records?view=2
```

```yaml
tables:
  - id: 1
    name: tasks
    views:
      - id: 2
        name: Active Tasks
        filters:
          and:
            - field: status
              operator: in
              value: [todo, in_progress]
        sorts:
          - field: priority
            direction: desc
```

| Parameter | Behaviour                                                                |
| --------- | ------------------------------------------------------------------------ |
| `filter`  | **Merged** with the view's filter using `and`: a request can only narrow |
| `sort`    | **Replaces** the view's sort entirely when present                       |
| `fields`  | The view's field configuration is **ignored** on this endpoint           |
| `groupBy` | The view's grouping is **ignored** on this endpoint                      |

To apply the whole view, fields and grouping included, read `GET /api/tables/:tableId/views/:viewId/records`. Every page component bound to the view reads it. It takes `page`, `limit`, `sort`, `q`, `aggregate`, a narrowing `filter`, and `fields` intersected with the view's list.

:::details View reads that surprise

- An unknown view, a table with no views, or a view you may not open answers `404`. A view with a grant opens on that grant; one without opens on the table's read.
- The view records route ignores a `groupBy` parameter: the view owns its grouping. If you may not read a grouping field, you get the view ungrouped.
- Its `aggregate` and `numerator`/`denominator` count the rows the view returns; a column the view does not list is refused.
- A `filter`, `sort` or search on a column the view does not list is refused or skipped. Deleted rows are never included.
- A public view needs no session. A reader whose list of the table admits no row gets `404`.
- A view definition (`GET /api/tables/:t/views`, `…/views/:v`, or `views` in `GET /api/tables/:t`) lists only the fields, conditions, sorts and grouping you may read. A numeric view id stays a number.

:::

## Reaching deleted rows

| Parameter              | Result                                     |
| ---------------------- | ------------------------------------------ |
| `?includeDeleted=true` | Active **and** deleted rows in one listing |
| `?deleted=true`        | Deleted rows only: a trash listing         |

`includeDeleted` must be exactly `true`; any other value excludes deleted rows. See **Soft Delete and Restore**.
