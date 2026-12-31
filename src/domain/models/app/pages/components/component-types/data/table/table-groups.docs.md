# Grouping and Totals in a Grid

> A `table` read through one of its table's views, grouped by a field, with totals for the grid and for each group.

Use when the person asks: "group the deals by region", "show the total value at the bottom", "how many deals per stage", "let me switch between saved views".

## Operation

No operation ships for this yet: edit the config below. A single figure or a chart on a page is `add_summary` (**KPI Cards**, **Charts**).

## Config

```yaml
tables:
  - name: deals
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: region, type: single-select, options: [North, South] }
      - { id: 3, name: value, type: currency, currency: EUR }
    views:
      - id: by_region
        name: By region
        groupBy: { field: region, direction: asc }
pages:
  - name: deals
    path: /deals
    components:
      - type: table
        dataSource: { table: deals, view: by_region }
        summary:
          - { field: name, function: count, label: Deals }
          - { field: value, function: sum, label: Pipeline value }
```

## Constraints on views and groups

- `dataSource.view` reads through the view, which owns the filter, the sort, the grouping and the visible fields.
- Refused: `dataSource.filter`, `dataSource.sort` or `dataSource.fields` beside `view`. Put them on the view.
- `thenBy` nests up to two more levels. Refused: the same field at two levels.
- A single-select or status field groups in its declared option order. A relationship group is named by its `displayField`.
- A table with views draws a **Views** switcher above the grid; `viewSwitcher: false` removes it.
- **Export** is off on a view-bound grid, since it reads the table. Bind to the table with a `dataSource.filter` when you need one.
- A page bound to a public view shows the grid to visitors who are not signed in.

## Constraints on totals

- `summary` adds totals for the grid and for each group.
- A group header counts the whole result, not only the rows on the page. Folded groups keep their totals.
- On a grid bound to a read endpoint, the summary covers the rows the endpoint returned, not the whole collection.

## Prove it live

Open `/deals`: a header per region with its count, and a footer reading "Deals" and "Pipeline value" for the whole table.
