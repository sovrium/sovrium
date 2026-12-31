# Tables & Filter Bars

> The `table` component: records as a grid a reader sorts, selects and pages through, with the columns you choose and how the grid is laid out.

Use when the person asks: "show all our clients in a table", "a page listing the invoices", "only show the client and the amount", "keep the client name visible when I scroll sideways".

## Operation

`add_page` with `pattern: list` makes a page holding a `table` of every field of the entity:

```bash
sovrium op add_page --json '{"pattern": "list", "entity": "Invoices"}'
```

Choosing the columns, their labels or the layout has no operation yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: client, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: notes, type: long-text }
      - { id: 4, name: internal_ref, type: single-line-text }
pages:
  - name: invoices
    path: /invoices
    components:
      - type: table
        dataSource: { table: invoices }
        phoneLayout: rows # each row becomes a two-line item on a phone
        emptyMessage: No invoice yet
        columns:
          - { field: client, label: Client, frozen: true } # stays put when scrolling sideways
          - { field: amount }
          - { field: notes, truncate: true } # one line, the full text in a tooltip
          - { field: internal_ref, visible: hidden } # off until ticked in Hide fields
```

<!-- sovrium:options type:table depth=3 -->

## Constraints on columns

- Without `columns`, the grid lists every field the reader may read. A column on a field she may not read is not drawn and not named in the page.
- A column is headed by its `label`, else the field's label, else the field name made readable (`unit_price` reads `Unit Price`).
- `secondaryField` draws a second field as a muted line under the cell.
- `visible: false` removes a column entirely; `hidden` lists it under **Hide fields**, unticked. Refused at load: a grid with no column visible at the start.
- Sorting is not offered on `button`, `json`, `array`, attachment, `rich-text`, `geolocation`, `signature` or `sheet` fields, nor on a column whose header has no text.
- A filter bar that narrows this grid: **Filter Bars**. Formats and colours of cells: **Formatting Grid Cells**.
- Reference: shadcn/ui Data Table. Reference: shadcn/ui Table.

## Constraints on layout

- `rowHeight` (`short`, `medium`, `tall`) fixes the height for every reader. With none declared, rows are `short` and a reader picks her own.
- `layout: fill` fills a bounded parent and scrolls inside itself. It needs an ancestor with a set height; inside a tab panel, the tabs declare `layout: fill` too.
- `readOnly: true` hides every edit control.
- `rowColorField` fills each row with a field's option colour. Refused by `sovrium validate`: a field the table does not have. An option with no colour leaves its row unfilled, and a filled row is never striped.
- `emptyMessage` speaks while there are no rows; `noMatchMessage` (`'No invoice matches {query}'`) when a search matches nothing.
- Below 768px a grid that opens its rows hides its action columns: the actions stay reachable from what the row opens. A grid read as items (`phoneLayout: rows` or `rows-always`) keeps them at the end of each item, or in its one Actions menu under `rowActions.display: menu`.
- Without `dataSource`, a table draws the `tableHeaders` and `tableRows` you write, with `tableColumns` for `className` and `align`. Refused: declaring both `dataSource` and the written rows.

## Prove it live

Open `/invoices`: one row per invoice, the client column stays put when scrolling sideways, and **Hide fields** lists `internal_ref` unticked.
