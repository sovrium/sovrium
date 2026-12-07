# Tables & Filter Bars

> The data grid (columns, formats, grouping, summaries and paging), plus the filter-bar that narrows it and everything else listening on the same channel. Actions and editing in the grid have their own pages.

A `table` shows records as a grid your readers sort, select and page through. Bind it to a table and it lists every field the reader may read.

```yaml
- type: table
  dataSource: { table: deals }
```

## Choosing the columns

`columns` picks the fields and their order. A column is headed by its `label`, else the field's label, else the field name made readable (`unit_price` reads `Unit Price`).

```yaml
- type: table
  dataSource: { table: deals }
  columns:
    - { field: name, label: Deal, frozen: true } # stays put when the grid scrolls sideways
    - { field: value, format: currency }
    - { field: owner, secondaryField: region } # region as a muted line under the owner
    - { field: notes, truncate: true } # one line, the full text in a tooltip
    - { field: internal_ref, visible: hidden } # off until the reader ticks it in Hide fields
```

Without `format`, a cell reads by its field type: an amount in its currency, a date in the page language, an email or a phone number as a link, an option as its chip, and a long text in as many lines as its row holds, the whole text on hover. Several values, whether linked records, options, list entries or files, read as one line of chips ending in « +N », which names the ones it hides; a phone row and the record sheet show them all. An empty cell reads as a muted dash.

:::details When a column is refused, hidden or not sortable

- `visible: false` removes a column entirely. `hidden` lists it under **Hide fields**, unticked. A grid with no column visible at the start is refused at load.
- A column on a field the reader may not read is not drawn and not named in the page.
- Sorting is not offered on `button`, `json`, `array`, attachment, `rich-text`, `geolocation`, `signature` or `sheet` fields, nor on a column whose header has no text. Over a server-paged read endpoint, only the columns the endpoint lists in its `sortKeys` sort.

:::

## Formatting values

`format` sets how one column reads. The examples are for an English page; every format follows the page language.

| `format`                                              | Reads as                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `currency`, `percentage`, `compact`                   | `€48,500`, `42%`, `12K`                                                               |
| `bytes`, `duration`                                   | `1.5 KB`; `180 ms`, `2 min 18 s` (seconds over a `duration` field, else milliseconds) |
| `short-date`, `long-date`, `datetime`                 | `Sep 22` (the year only when it differs), `March 15, 2026`, a date and time           |
| `time`, `time-ms`                                     | `18:00` or `6:00 PM` (the field's `timeFormat`), `14:03:07.512`                       |
| `relative-date`, `relative-time`, `day-relative-time` | `yesterday`, `5 min. ago`, `Today 06:00` (`day-relative-time-seconds` adds seconds)   |
| `yes-no`, `check-cross`, `short-id`                   | `Yes` or `No`, `✓` or `✗`, a long id cut to its first 8 and last 4 characters         |

`valueLabels` renames values in one column (`{ draft: To review }`) without touching the record. `copyLabel` adds a copy button to each cell. `badgeForm` draws a column's chips `filled`, `outline` or `outline-dot`.

## Highlighting cells

`cellStyle` rules colour a cell when its value matches. A `tone` (`success`, `warning`, `error`, `muted`) also colours the chip or link inside the cell, which a `className` cannot reach.

```yaml
- type: table
  dataSource: { table: invoices }
  columns:
    - field: status
      cellStyle: [{ when: { eq: overdue }, tone: error }]
```

A rule compares with `eq`, `neq`, `in`, `notIn`, `contains`, `gt`, `lt`, `gte`, `lte`, `isEmpty` or `isNotEmpty`. A rule with neither `tone` nor `className` is refused.

## Opening a row

`onRowClick` decides what a click on a row does: `{ type: navigate, path }`, `{ action: openSheet, component }` to open a sibling `sheet`, or `{ type: seek, target, time }` to move a video or audio player. `rowExpand: true` opens the row's full record in a panel beside the grid instead, with every field of the table. Pass an object to choose:

```yaml
- type: table
  dataSource: { table: deals }
  columns: [{ field: name }, { field: stage }]
  rowExpand:
    fields: [name, stage, notes] # any field, column or not
    canEdit: false # read-only panel
    title: Deal detail
```

:::details When a row click or `rowExpand` is refused

- `onRowClick` with any other action (`crud`, `automation`, `toast`, `fetch`…). Open a `sheet` and put the action in its footer. A sheet can also bind another table or serve two grids.
- `rowExpand` with `onRowClick` on the same grid. Keep one; `rowExpand: false` beside `onRowClick` is fine.
- `rowExpand` on a grid bound to a read endpoint. Open a `sheet` with its own `recordFields` through `onRowClick: { action: openSheet, component: <sheet id> }`.

:::

## Views, grouping and summaries

`dataSource.view` reads through one of the table's views, which owns the filter, the sort, the grouping and the visible fields. Declare `groupBy: { field: region }` on the view to group the grid. `summary` adds totals, for the grid and for each group.

```yaml
- type: table
  dataSource: { table: deals, view: by_region }
  summary:
    - { field: name, function: count, label: Deals }
    - { field: value, function: sum, label: Pipeline value }
```

:::details How views, groups and totals behave

- `thenBy` nests up to two more levels. The same field at two levels is refused. A single-select or status field groups in its declared option order. A relationship group is named by its `displayField`.
- A header counts the whole result, not only the rows on the page. Folded groups keep their totals.
- On a grid bound to a read endpoint, the summary covers the rows the endpoint returned, not the whole collection.
- A table with views draws a **Views** switcher above the grid. `viewSwitcher: false` removes it.
- `dataSource.filter`, `dataSource.sort` or `dataSource.fields` beside `view` is refused. Put them on the view.
- **Export** is off, since it reads the table. Bind to the table with a `dataSource.filter` when you need one.
- A page bound to a public view shows the grid to visitors who are not signed in.

:::

## Search, filters and paging

A grid draws no search box or filter of its own. Compose them on the page, publishing on a channel the grid reads with `dataSource.bindTo` and `sharedFilter: {}`. The library block `block/data-table-toolbar` adds the usual set. `pagination` shows 25 rows a page, and the reader can switch a numbered grid to 50 or 100. `style: loadMore` or `infinite` appends pages instead.

```yaml
- type: table
  dataSource: { table: candidates }
  pagination: { pageSize: 50, style: loadMore }
```

:::details Paging and searching limits

- `toolbar` or `search` on a `table` is refused. Compose the controls instead. A grid needs no refresh button: it follows its table for a signed-in reader, who also finds the grid as she left it, on any device: shown columns, their order and widths, row height, grouping, header sort and page size, per page and per grid, while the grid's `props.id` and the page `path` stay the same. **Reset view** forgets it. Filters, the search term and a switcher's view are never kept; a visitor keeps his arrangement for the visit only.
- A page holds at most 100 rows. A larger `pageSize` is refused. `dataSource.limit` caps the rows in all.
- Under `loadMore` and `infinite`, a filter using `between`, `doesNotContain` or `isNoneOf` narrows only the loaded rows, `equals` is case-sensitive, and pages already shown are not read again when the table changes, until the sort, filters or search change or the page reloads.

:::

## Layout and empty states

`rowHeight` is `short`, `medium` or `tall`; with none declared the grid draws `short` rows, and a reader may still pick another height for her visit. `layout: fill` fills a bounded parent and scrolls inside itself. `readOnly: true` hides every edit control. `rowColorField` fills each row with a field's option colour. `emptyMessage` speaks while there are no rows, and `noMatchMessage` when a search matches nothing.

```yaml
- type: table
  dataSource: { table: tickets }
  layout: fill
  phoneLayout: rows # each row becomes a two-line item on a phone
  rowColorField: priority
  noMatchMessage: 'No ticket matches {query}'
```

:::details Layout edge cases

- `layout: fill` needs an ancestor with a set height. Inside a tab panel, the tabs must declare `layout: fill` too.
- `rowColorField` naming no field of the table is refused by `sovrium validate`. An option with no colour leaves its row unfilled, and a filled row is never striped.
- Below 768px a grid that opens its rows hides its action columns: the actions stay reachable from what the row opens. A grid read as items (`phoneLayout: rows` or `rows-always`) keeps them: each item ends with its row's buttons, or with its one Actions menu under `rowActions.display: menu`.

:::

## Written tables

Without `dataSource`, a table draws the `tableHeaders` and `tableRows` you write. Declaring both is refused. Reference: shadcn/ui Table.

```yaml
- type: table
  tableHeaders: [Time, Name, Covers]
  tableRows: [['19:00', Martin, '4'], ['20:30', Okafor, '2']]
  tableColumns: [{ className: font-mono }, {}, { align: right }]
```

## Configuration

<!-- sovrium:options type:table depth=3 -->

## `filter-bar`

One set of conditions, published to every data component on the same channel. A reader removes a condition with its chip, or adds one from the builder. Reference: shadcn/ui Data Table, its toolbar's faceted filter.

```yaml
components:
  - type: filter-bar
    publishes: { bindTo: invoices-filter, url: true } # url keeps the chips in the address
    fields:
      - { name: amount, label: Amount, kind: number }
      - { name: issued_at, label: Issued, kind: date }
    conditions:
      - { field: status, operator: eq, value: paid }
  - type: table
    dataSource: { table: invoices, bindTo: invoices-filter, sharedFilter: {} }
```

The bar binds to no table, so one bar can narrow a grid, a board and a chart over different tables. `fieldsFrom: { table }` offers a table's fields instead of listing them.

:::details When a filter bar is refused or narrows nothing

- `publishes.bindTo` is required: a bar with no channel would narrow nothing. Declare exactly one of `fields` and `fieldsFrom`. A `conditions` entry on a field the bar does not offer is refused at boot.
- A `kind` sets the operators: `text` adds `starts with`, `number` and `date` add `between`, a date adds `is within` the last 7 or 30 days or the next 7.
- The reader can remove the bar's chips. A filter that must always apply belongs in the grid's `dataSource.filter`.

:::

<!-- sovrium:options type:filter-bar depth=3 -->

## Related reading

- **Row and Bulk Actions**: buttons on rows and on the selection.
- **Working in the Grid**: editing cells, adding rows and live refresh.
- **Opening a Row Inline**: the record drawn under its row.
- **Data Binding**: `dataSource`, views and shared-filter channels in full.
