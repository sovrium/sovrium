# How a Bound Read Model Loads

> How many rows each component shows from a read model, when it reads, how totals behave over pages, and what the reader sees when a read fails.

Use when the person asks: "the table shows only 20 invoices", "why is the total empty under my table?", "the chart is missing rows", "the read model block says it could not load".

## Operation

No operation ships for this yet: edit the config below.

## Config

A `table` bound to a read model pages through its answer; set the page size on the component:

```yaml
tables:
  - {
      name: invoices,
      fields:
        [
          { id: 1, name: number, type: single-line-text },
          { id: 2, name: amount, type: currency, currency: EUR },
        ],
    }
readModels:
  - { name: all-invoices, kind: query, table: invoices, fields: [number, amount] }
pages:
  - name: invoices
    path: /invoices
    components:
      - { type: table, dataSource: { readModel: all-invoices }, pagination: { pageSize: 50 } }
```

## Constraints

- A `kpi` shows the first row. A `table` pages through the answer 20 rows at a time, or by its own `pagination.pageSize`; a click on a column header orders the whole answer.
- Every other component draws up to 100 rows, the most one read answers. Give the read model a `limit` or a param to keep it to what the screen shows.
- A `summary` footer on a `table` totals the answer only when the grid holds all of it; over several pages it shows no figure. For a total over a long answer, show a metric of a read model without `groupBy` in a `kpi`.
- A `kpi`, a `table`, a `chart` and a `kanban` arrive with their rows and send no request when they start. A `list` and a `container` row template are in the page's HTML, readable before any script runs. A `gallery`, an `event-calendar` and a `timeline` read when they start.
- Two components asking the same read model with the same params share one read. An answer too large for the page is read just after the page arrives, in one request with the others left out.
- After a write, a `container` row template shows the new answer only on the next page load.
- A failed read never fails the page: the rest is drawn, and the component says it could not load.
- A param the read model refuses (a path segment of the wrong type) is refused on every read, so there is no Retry: correct the address or the binding. A `code` read model told to wait (`429` or `503`) offers a Retry.
- A reader the read model does not serve sees no row of it, and a figure shows a dash.

## Prove it live

Open `/invoices` with 120 invoices: the table shows 50 rows and three pages, and a click on the `amount` header orders all 120.
