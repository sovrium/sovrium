# Filter Bars

> The `filter-bar` component: one set of filter conditions a reader builds, published to every grid, board or chart listening on the same channel.

Use when the person asks: "let me filter the invoices by amount", "add filters above the table", "show only paid invoices by default", "keep my filters in the link I share".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: amount, type: decimal }
      - { id: 2, name: issued_at, type: date }
      - { id: 3, name: status, type: single-select, options: [draft, paid] }
pages:
  - name: invoices
    path: /invoices
    components:
      - type: filter-bar
        publishes: { bindTo: invoices-filter, url: true } # url keeps the chips in the address
        fields:
          - { name: amount, label: Amount, kind: number }
          - { name: issued_at, label: Issued, kind: date }
          - { name: status, label: Status, kind: text }
        conditions:
          - { field: status, operator: eq, value: paid } # the bar opens on this
      - type: table
        dataSource: { table: invoices, bindTo: invoices-filter, sharedFilter: {} }
```

<!-- sovrium:options type:filter-bar depth=3 -->

## Constraints

- A reader builds each condition as a row (a field, an operator, a value) and removes one with its chip.
- The bar binds to no table, so one bar can narrow a grid, a board and a chart over different tables. `fieldsFrom: { table }` offers a table's fields instead of listing them.
- `publishes.bindTo` is required: a bar with no channel would narrow nothing. Declare exactly one of `fields` and `fieldsFrom`.
- Refused at boot: a `conditions` entry on a field the bar does not offer.
- A `kind` sets the operators: `text` adds `starts with`, `number` and `date` add `between`, a date adds `is within` the last 7 or 30 days or the next 7.
- A bar holds at most 20 conditions.
- The reader can remove the bar's chips. A filter that must always apply belongs in the grid's `dataSource.filter`.
- A signed-in reader finds her conditions again on her next visit; **Reset filters** brings back the ones the bar opens with.
- An address carrying conditions opens on them, ahead of the reader's own. A remembered condition on a field she may no longer read is dropped.
- A change is kept for the reader the page was drawn for; a page left open from someone else keeps nothing.

## Prove it live

Open `/invoices`: the grid shows only paid invoices with a "Status is paid" chip; remove the chip and every invoice is back.
