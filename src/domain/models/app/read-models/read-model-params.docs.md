# Read Model Params

> Give a read model typed inputs, such as a client or a status, set by the page that shows it or by the API caller.

Use when the person asks: "show the invoices of one client", "filter the read model by status", "pass the client from the page address", "why is my param refused with 400?".

## Operation

No operation ships for this yet: edit the config below.

## Config

A read model declares each input with a type. A condition reads it as `$params.<name>`, code as `context.params.<name>`, and the API takes it as a query parameter:

```yaml
tables:
  - { name: clients, fields: [{ id: 1, name: name, type: single-line-text }] }
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - {
          id: 2,
          name: client,
          type: relationship,
          relatedTable: clients,
          relationType: many-to-one,
        }
      - { id: 3, name: amount, type: currency, currency: EUR }
      - { id: 4, name: status, type: single-select, options: [unpaid, paid] }
readModels:
  - name: client-invoices
    kind: query
    params: [{ name: client, type: id, required: true }, { name: status, type: text }]
    table: invoices
    fields: [number, amount, status]
    where:
      - { field: client, operator: eq, value: $params.client }
      - { field: status, operator: eq, value: $params.status }
```

An optional param left out drops the conditions that read it, so this one lists every invoice of the client when no status is given.

## Constraints

- A param type is `text`, `number`, `date` (an ISO date), `boolean` or `id` (a record id). A param may declare a `default`, used when it is not given.
- A value is checked against its type and compared as a value, never pasted into a query.
- A required param left out, a value of the wrong type, or a param the read model does not declare answers 400 `{ error, param }` naming it.
- `limit`, `offset` and `sort` are the engine's and cannot be param names.
- `between` and `in` take a list written in the config. `sovrium validate` refuses a param or `$currentUser` given to them. For a range chosen at read time, write two conditions, `gte` and `lte`, each with its own param.

## Prove it live

`GET /api/read-models/client-invoices?client=3` lists client 3's invoices; the same request without `client` answers 400 naming `client`.
