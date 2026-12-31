# Record Actions: Lists and Figures

> Read a filtered, sorted, paged set of records in a workflow step, or compute counts, sums, averages, extremes and percentiles in the database without pulling rows.

Use when the person asks: "every morning, take the pending orders by priority", "count the open tickets per agent", "what is the 95th percentile of response times?", "total the sales of the week".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: status, type: single-line-text }
      - { id: 3, name: priority, type: integer }
      - { id: 4, name: total, type: decimal }
automations:
  - name: morning-orders
    trigger: { type: cron, expression: 'every weekday at 08:00' }
    actions:
      - name: pendingOrders
        type: record
        operator: list
        props:
          table: orders
          filter: { logic: and, conditions: [{ field: status, operator: equals, value: pending }] }
          sort: [{ field: priority, direction: desc }, { field: reference }]
          fields: [reference, total, status] # trims the output; not a permission boundary
          limit: 50
          offset: 0
      - name: rollup
        type: record
        operator: aggregate
        props:
          table: orders
          groupBy: status
          aggregations: [{ field: total, op: sum }, { field: total, op: p95 }]
```

## Constraints on `list`

- `list` (`table`, optional `filter`, `fields`, `sort`, `limit`, `offset`) filters, sorts and pages in the database, and answers `{ record, records }`.
- On `list`, `limit` only truncates.
- `matches` is refused in the `filter` of a `list`, `update`, `delete`, `batchDelete`, `upsert` or `aggregate` step. Test patterns in a `path` or `filter` condition.
- `in`, `notIn` and `notEquals` keep no row with an empty value; `notContains` keeps them. On a multi-select or a multi-person `user`, they read each value held.
- On a many-to-many link, `equals`, `in`, `notEquals` and `notIn` compare the ids of the linked records in every record step that takes a `filter`; the last two also keep a record with no link. `contains`, `startsWith` and `endsWith` compare their names (`displayField`). Any other operator fails the step before a record is read or changed, as does a `notEquals` or `notIn` value that is empty or is not an id. On a one-to-many link, only `isEmpty` and `isNotEmpty` are read, not counting linked records in the trash; `isEmpty` fails an `update` or `delete` step whose starter may not read every linked record.
- A value may be a relative date, as in a page's filter: `$today`, `$today+2d`, `$startOfMonth`, `$now-1h`, read in `SOVRIUM_TIMEZONE` when the step starts (inside a loop or a path, when that starts). Text a run brings in, such as `{{trigger.data.day}}`, is never read as one. Any other value starting like one (`$today+1m`) is compared as plain text, and `start` and `validate` warn.
- A `sort` field naming no column is refused, at start when written literally.
- When paging applies, an ascending `id` is added as the last sort key.

## Constraints on `aggregate`

- `aggregate` (`table`, `aggregations`, optional `filter`, `groupBy`) returns `{ rows }`: `count`, `sum`, `avg`, `min`, `max`, or a percentile `p50` to `p99`. Each figure reads `<field>_<op>` (`total_sum`, `duration_ms_p95`).
- A figure over no values is `null`, never `0`. More than 500 groups fails the step.
- `sum`, `avg` or a percentile on a non-number field is refused at load.
- A `groupBy` field named `count`, or like one of the step's figures, is refused at load.

## Prove it live

With a `run.json` of `{ "trigger": {} }`, `sovrium automations test morning-orders --input run.json` runs it now; the run shows the pending orders, highest priority first, and one row per status with `total_sum`.
