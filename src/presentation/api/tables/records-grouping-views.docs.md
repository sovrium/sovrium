# Grouping and Saved Views

> Split a records list into groups by a field's value and add totals to it, in the same request that returns the rows.

Use when the person asks: "orders grouped by region and status", "total amount per region", "count tasks per status with the list", "a sum at the bottom of the list".

## Operation

`GET /api/tables/:tableId/records` with `groupBy` (outermost first) and `aggregate`, each figure written `field:function` with `sum`, `count`, `avg`, `min` or `max`. For figures without rows, use **Aggregate Read**; for a stored filter and sort, **Saved Views over the API**.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/orders/records?groupBy=region,status&aggregate=amount:sum"
```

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

## Constraints on groups

- `groups` is a flat array: every level-1 group first, then every level-2 group. `path` holds the value at each level, so two regions' `shipped` groups stay apart. To build a tree, match each group to its parent on `path.slice(0, -1)`.
- The overall figures sit at the top level and cover the whole filtered result, not the page. Groups come in the order the sort first meets them.
- Cost grows with the number of distinct values, not the table size. Group by fields with a handful of values.

## Constraints on figures

- `?aggregate=sum:amount` (function first) is silently dropped: the answer is `200` with no aggregation. Write `amount:sum`. A JSON form also works: `?aggregate={"count":true,"sum":["amount"]}`.
- `sum` and `avg` take numbers; `min` and `max` numbers or dates (a date answers `2026-10-02`, a datetime the full timestamp). Any other field answers `400` naming it, a lookup through a link to many included. Use a `rollup` for linked records.
- Over no values, `min`, `max`, `sum` and `avg` answer `null`; `count` answers `0`.
- A `groupBy` or `aggregate` field you may not read, or one the table lacks, answers `404`.
- Deleted rows are left out: `?includeDeleted=true` (exactly `true`) adds them, `?deleted=true` lists only them (**Restore and Trash**).

## Prove it live

The call above answers `aggregations.sum.amount`; the same call with `aggregate=sum:amount` answers `200` with no `aggregations`.
