# Batched Reads

> Ask up to 50 reads (records lists, single records, figures and view rows) in one request, each answered as its own GET would be.

Use when the person asks: "load my dashboard in one request", "fetch several tables at once", "my page makes too many API calls", "why does my dashboard say rate limited".

## Operation

`POST /api/reads` with a `reads` list. Pages batch their widgets' reads this way on their own; call it from a script to do the same.

```json
{
  "reads": [
    {
      "key": "deals-count",
      "path": "/api/tables/deals/aggregate",
      "query": { "aggregate": "value:count" }
    },
    { "key": "open-deals", "path": "/api/tables/deals/records", "query": { "limit": "10" } }
  ]
}
```

## Constraints

- A read is a records list, a single record, a table's `aggregate` figures or a view's records.
- Each answer, in order, carries its `key`, `status` and `body`, exactly what its GET would answer you. Two identical reads are read once.
- Each read counts against your read budget. A batch that does not fit answers `429` with `Retry-After`, whole.
- On a page, each widget of a refused batch says it was rate limited and offers Retry. The page asks once more on its own when `Retry-After` has passed.
- Not 1 to 50 reads with distinct keys: `400`. Not `application/json`: `415`.
- A path that is not one of the four reads, or a table you may not read, answers that read `404`.
- Each query value holds at most 8,192 characters.

## Prove it live

`curl -b cookies.txt -X POST http://localhost:3000/api/reads -H 'content-type: application/json' -d @reads.json` answers one entry per key, each with `status: 200` and the body the GET gives.
