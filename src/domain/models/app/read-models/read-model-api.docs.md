# Reading a Read Model over the API

> Fetch a read model's rows from a script or another app: paging, sorting, params as query parameters, and the shape of a row.

Use when the person asks: "get the unpaid totals from my script", "page through the read model", "sort the answer by another column", "why does the read model answer 404?".

## Operation

No operation ships for this yet: call the route below.

## Config

A read model already declared, then one request:

```bash
curl -b cookies.txt "http://localhost:3000/api/read-models/client-invoices?client=3&limit=50&offset=50&sort=amount:desc"
```

It answers `{ rows, pagination }`. Each param the read model declares is a query parameter, beside the engine's `limit`, `offset` and `sort`.

## Constraints on paging and sorting

- `limit`: rows per page, 1 to 100, 20 when left out. Never more rows in all than the read model's own `limit`.
- `offset`: at most 10,000. A deeper page answers 400 naming `offset`. Narrow the read with a param, or export the table.
- `sort`: `<column>:asc` or `<column>:desc`, over a column of the answer other than an include. The declared `sort` applies otherwise. Ties are broken by record id, or by the groups.

## Constraints on the answer

- A row of a read model that does not group keeps its record's `id`. A grouped row has none.
- An id, and a link to one record listed in `fields` or used as a group, read as the records API spells them: the id as text (`"3"`).
- When the link's relationship field declares a `displayField` the reader may read, the row carries the linked record's label under `_display.<field>`, grouped rows included.
- An unknown read model and one the reader may not read answer the same 404, before any param is looked at.
- The `X-Sovrium-Read-Set` header names the tables the answer read. For `code`, these are the tables the run read and, among those the reader may read, the tables its rows draw a value from (a lookup, rollup or count, a linked record's label).
- `POST /api/reads` takes a read model as one of its reads, each counted against the reader's read budget.

## Prove it live

Ask the same read model with `limit=1`, then with `offset=10001`: the first answers one row and its `pagination`, the second answers 400 naming `offset`.
