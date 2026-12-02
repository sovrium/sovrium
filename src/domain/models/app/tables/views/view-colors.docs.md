# Colours

> Colour a view's rows and cells by condition or by scale, and cells by hand, so what needs attention stands out wherever the view is shown.

A view can colour a row, or one cell, when a condition holds: a deal above 10,000 in green, a lost one in red. Every grid that shows the view draws its colours.

```yaml
views:
  - id: pipeline
    name: Pipeline
    fields: [company, amount, stage]
    colors:
      - when: { field: stage, operator: equals, value: lost }
        color: '#fecaca'
      - when: { field: amount, operator: greaterThan, value: 10000 }
        color: '#bbf7d0'
      - when: { field: stage, operator: equals, value: won }
        color: '#16a34a'
        target: amount # colours one cell instead of the row
```

## Colour rules

`when` is written as a view filter, and `color` is a `#rrggbb` fill. For a row, the first rule that holds wins; for a cell, the first rule targeting that field. A record no rule matches keeps the grid's usual look.

Each record of `GET /api/tables/{table}/views/{view}/records` carries its colours as `_colors: { row, cells }`. The grid draws the text over a fill in black or white, whichever stays legible.

:::details When a rule is skipped or refused

- A rule whose condition reads, or whose target is, a field the reader may not read (or reads masked) is skipped for her. A public view's visitor reads only the view's `fields`.
- A view holds at most 20 rules.
- A `query` view, a rule reading a field the table lacks, and a rule colouring a field the view does not show are refused at load, naming the view.

:::

## Colour scales

A scale shades each cell of a number column by where its value sits between two ends, as a spreadsheet shades its highest and lowest figures.

```yaml
views:
  - id: overview
    name: Overview
    fields: [line, spent]
    colors:
      - target: spent
        scale: { min: '#ffffff', max: '#ff0000' } # add mid for a third colour
```

`from` and `to` set the values the ends sit at. Left out, they are the lowest and highest value the reader may read, across every page. A value past an end takes that end's colour, and an empty value is not filled.

:::details When a scale is skipped or refused

- A scale on a field the reader may not read, or reads masked, is not drawn for her.
- A target that is not a number, integer, decimal, currency, percentage, duration or rating field is refused at load, and so is a `from` not lower than its `to`.
- When `from` equals `to`, every value takes `min`.

:::

## Colours set by hand

`cellColors: true` on a table lets a person colour cells herself, as in a spreadsheet:

```yaml
tables:
  - name: budgets
    cellColors: true
```

A writer sends `cellColors` (fills) or `cellTextColors` (text) with an update, alone or beside `fields`. `null` clears one colour and keeps the other:

```http
PATCH /api/tables/budgets/records/101
{ "cellColors": { "line": "#fde68a", "spent": null }, "cellTextColors": { "line": "#7f1d1d" } }
```

To colour a range, send a batch update (`PATCH /api/tables/budgets/records/batch`): every colour of the batch is stored, or none. The answer is the record with its colours as stored.

Each record a read returns carries `_cellColors` and `_cellTextColors`, holding only the fields the reader may read unmasked. Setting a colour leaves `updatedAt` alone, writes no history and starts no automation or webhook.

On a view, a cell's fill comes from a matching rule first, then a scale, then the one set by hand. Over a rule or scale fill, the text takes a legible colour instead of the one set by hand. The text colour you set over your own fill is drawn as chosen, so pick one that contrasts.

:::details When a colour is refused

- Only `#rrggbb` colours are accepted.
- A person may colour a cell only where she may write the field. A refused colour answers as a write of that field would, including a record-state lock.
- A table without `cellColors` answers `400`, `Table "budgets" does not keep cell colours`, and stores nothing.
- One record's colours may hold at most 64 KiB; past that, `400` "The colours of one record may hold at most 64 KiB".
- A table whose primary key spans several fields is refused at load: `cellColors needs records identified by a single field`.
- Removing `cellColors` keeps the stored colours unread, so they come back if you set it again.
- Colours are not in an account's data export.
- A colour change makes pages open on its table read it again. Each reader receives only the colours of the fields she may read.

:::

## Configuration

<!-- sovrium:options ViewColorRuleSchema -->

<!-- sovrium:options ViewColorScaleSchema -->
