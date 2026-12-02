# Opening a Row Inline

> `rowExpand.placement: inline`: the row's record drawn as one full-width row directly under it, so the rest of the list stays in sight.

`placement: inline` draws a row's record under the row instead of in a panel beside the grid. Use it for a timeline, a support thread or a run history, where the panel would cover the list.

```yaml
- type: table
  dataSource: { table: events }
  columns: [{ field: happened_at }, { field: title }, { field: status }]
  rowExpand:
    placement: inline
    fields: [report]
    single: false # several rows may stay open
```

The inline row shows what the panel would: the `fields` you list, with the same `canEdit` and `title`. With `single: true`, the default, opening a row closes the one already open.

:::details How inline rows behave on refresh and on a phone

- When the grid reads again, an open row still on the page stays open with fresh values. A row that left the page closes.
- On a phone read as rows (`phoneLayout: rows`), the record is drawn under its row's item.
- `single` has no effect on the panel placement, which shows one record at a time.

:::
