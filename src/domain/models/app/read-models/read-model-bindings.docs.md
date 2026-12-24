# Binding a Component to a Read Model

> Show a read model in a table, a list, a chart or a figure, with params taken from the page address or the signed-in person.

Use when the person asks: "show the client's unpaid total on its page", "a table of this client's invoices", "chart revenue per month", "a figure of what is still owed".

## Operation

No operation ships for this yet: edit the config below.

## Config

Give the component `dataSource: { readModel, params }`. It draws the answer's columns by name; a `kpi` also names the column it shows:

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
      - { id: 3, name: status, type: single-select, options: [unpaid, paid] }
readModels:
  - name: client-invoices
    kind: query
    params: [{ name: client, type: id, required: true }, { name: status, type: text }]
    table: invoices
    fields: [amount, status]
    where:
      [
        { field: client, operator: eq, value: $params.client },
        { field: status, operator: eq, value: $params.status },
      ]
  - name: client-balance
    kind: query
    params: [{ name: client, type: id, required: true }]
    table: invoices
    where:
      [
        { field: client, operator: eq, value: $params.client },
        { field: status, operator: eq, value: unpaid },
      ]
    metrics: [{ name: unpaid_total, op: sum, field: amount }]
pages:
  - name: client
    path: /clients/:client
    components:
      - type: kpi
        label: Unpaid
        dataSource:
          { readModel: client-balance, params: { client: $param.client }, value: unpaid_total }
      - type: table
        dataSource:
          { readModel: client-invoices, params: { client: $param.client, status: unpaid } }
```

The page reads each read model as it is drawn, as the reader. There is nothing to set for freshness: every read runs the read model again, and after a write on the page the bound components read again.

## Constraints on the binding

- `table`, `list`, `gallery`, `kanban`, `event-calendar`, `timeline`, `chart`, `kpi`, and a `container` with a row template take a read model.
- A read model only reads. A `form` never takes one, and a grid bound to one offers no new row, no editing and no delete.
- A param value is a literal, `$param.<segment>` of the page path, or `$currentUser.<path>`. A read model's own conditions read `$currentUser.id` or `$currentUser.role`.
- Each value is resolved for the request and handed over as one value, which the read model checks against the param's type.
- A page whose binding needs `$currentUser` is not drawn for a visitor. It answers 401, as a page with a `$currentUser` filter does.
- `sovrium validate` and the server refuse, naming what is wrong: a read model the app does not declare, a param it does not take, a required param left out, a column its answer does not have, a `form` given a read model, and a grid set to `readOnly: false` over one.

## Prove it live

Open `/clients/3` signed in: the figure shows client 3's unpaid total, and the table lists its invoices 20 at a time.
