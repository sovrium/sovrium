# Read Models

> Declare a read across several tables once, under a name, and bind components to it. Each reader gets the rows and columns her own permissions allow.

Use when the person asks: "show each client with what it still owes", "total the pipeline per owner", "a project with its open tasks", "revenue per month".

## Operation

No operation ships for this yet: edit the config below.

## Config

A read model is declared at the root of the config. A `query` read model names a base table, its conditions, groups and figures:

```yaml
tables:
  - { name: clients, fields: [{ id: 1, name: name, type: single-line-text }] }
  - name: invoices
    fields:
      - {
          id: 1,
          name: client,
          type: relationship,
          relatedTable: clients,
          relationType: many-to-one,
        }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: status, type: single-select, options: [draft, sent, paid] }
      - { id: 4, name: issued_on, type: date }
readModels:
  - name: unpaid-by-client
    kind: query
    table: invoices
    where: [{ field: status, operator: neq, value: paid }]
    groupBy: [client] # or { field: issued_on, bucket: month }
    metrics: [{ name: unpaid_total, op: sum, field: amount }, { name: invoice_count, op: count }]
    sort: [{ field: unpaid_total, direction: desc }]
```

A component shows it with `dataSource: { readModel: unpaid-by-client }`, and `GET /api/read-models/unpaid-by-client` answers the same rows.

## Constraints on writing a query

- Prefer `query` to `code`: it is declared, never SQL, costs a few database statements whatever the number of rows, runs the same on SQLite and PostgreSQL, and `sovrium validate` checks every name it uses.
- An `include` follows a relationship field of the base table, many-to-many too. Its `fields` answer an object for a link to one record, or a list of at most the first 100 linked records, by id. Its `metrics` are a per-record rollup over all of them.
- Every condition applies, in the page filter vocabulary. Computed columns use the formula language.
- A date `groupBy` field may be cut by `day`, `week` (from Monday), `month`, `quarter` or `year`. Each bucket is named by its first day, `YYYY-MM-DD`.
- A date is a calendar day. A date-time is cut at midnight in the instance's zone, `SOVRIUM_TIMEZONE` (UTC when unset).
- A date-time field with its own `timeZone` is cut in that zone. A `local` field is cut in the instance's zone, since one answer serves every reader.
- Zone rules apply from 1970 to 2100. Outside that range, SQLite uses the offset of the nearest year in it.
- `sovrium validate` and the server refuse a read model of either kind whose table, included table or `reads` is served from an outside database, naming the read model and the table.

## Constraints on replacing a webhook automation

- A page reading a webhook automation of its own app through `dataSource.system` keeps working. When every step only reads (record reads, code, conditions, the webhook answer), `sovrium validate` prints a `Warning:` naming the automation and the page.
- The same read as a read model runs with each reader's permissions and writes no run. An automation that writes, sends, calls a connection or asks an AI gets no warning.

## Prove it live

`curl -b cookies.txt http://localhost:3000/api/read-models/unpaid-by-client` answers `{ rows, pagination }`: one row per client with `unpaid_total` and `invoice_count`, largest first.

<!-- sovrium:options ReadModelQuerySchema depth=2 -->
