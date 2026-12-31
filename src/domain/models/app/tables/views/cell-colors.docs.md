# Cell Colours Set by Hand

> Let a person colour a table's cells and their text herself, as in a spreadsheet, stored with the record and drawn wherever she may read the field.

Use when the person asks: "let me highlight a cell in yellow", "colour this range of cells", "mark the cells I need to check", "change the text colour of a cell".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: budgets
    cellColors: true # people may colour cells they may write
    fields: [{ id: 1, name: line, type: single-line-text }, { id: 2, name: spent, type: decimal }]
```

A writer sends `cellColors` (fills) or `cellTextColors` (text) with an update, alone or beside `fields`; `null` clears one colour and keeps the other: `PATCH /api/tables/budgets/records/101` with `{ "cellColors": { "line": "#fde68a", "spent": null }, "cellTextColors": { "line": "#7f1d1d" } }`.

## Constraints on writing colours

- To colour a range, send a batch update (`PATCH /api/tables/budgets/records/batch`): every colour of the batch is stored, or none. The answer is the record with its colours as stored.
- Only `#rrggbb` colours are accepted.
- A person may colour a cell only where she may write the field. A refused colour answers as a write of that field would, including a record-state lock.
- A table without `cellColors` answers `400`, `Table "budgets" does not keep cell colours`, and stores nothing.
- One record's colours may hold at most 64 KiB; past that, `400` "The colours of one record may hold at most 64 KiB".
- A table whose primary key spans several fields is refused at load: `cellColors needs records identified by a single field`.
- Setting a colour leaves `updatedAt` alone, writes no history and starts no automation or webhook.

## Constraints on reading colours

- Each record a read returns carries `_cellColors` and `_cellTextColors`, holding only the fields the reader may read unmasked.
- On a view, a cell's fill comes from a matching rule first, then a scale, then the one set by hand (**Colours**). Over a rule or scale fill, the text takes a legible colour instead of the one set by hand. The text colour you set over your own fill is drawn as chosen, so pick one that contrasts.
- Removing `cellColors` keeps the stored colours unread, so they come back if you set it again.
- Colours are not in an account's data export.
- A colour change makes pages open on its table read it again. Each reader receives only the colours of the fields she may read.

## Prove it live

After the `PATCH` above, `GET /api/tables/budgets/records/101` carries `"_cellColors": { "line": "#fde68a" }` and `"_cellTextColors": { "line": "#7f1d1d" }`, with `updatedAt` unchanged.
