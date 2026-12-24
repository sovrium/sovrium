# Opening a Row Inline

> `rowExpand.placement: inline`: the row's record drawn as one full-width row directly under it, so the rest of the list stays in sight.

Use when the person asks: "open the details under the row, not on the side", "let me read each run's report without leaving the list", "keep several rows open at once".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: events
    fields:
      - { id: 1, name: happened_at, type: datetime }
      - { id: 2, name: title, type: single-line-text }
      - { id: 3, name: report, type: long-text }
pages:
  - name: events
    path: /events
    components:
      - type: table
        dataSource: { table: events }
        columns: [{ field: happened_at }, { field: title }]
        rowExpand:
          placement: inline
          fields: [report]
          single: false # several rows may stay open
```

## Constraints

- Use it for a timeline, a support thread or a run history, where a panel beside the grid would cover the list.
- The inline row shows what the panel would: the `fields` you list, with the same `canEdit` and `title`.
- With `single: true`, the default, opening a row closes the one already open. `single` has no effect on the panel placement, which shows one record at a time.
- When the grid reads again, an open row still on the page stays open with fresh values. A row that left the page closes.
- On a phone read as rows (`phoneLayout: rows`), the record is drawn under its row's item.

## Prove it live

Open `/events` and click two rows: each report shows under its row, and both stay open.
