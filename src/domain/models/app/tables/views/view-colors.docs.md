# Colours

> Colour a view's rows and cells by condition or by scale, so what needs attention stands out wherever the view is shown.

Use when the person asks: "show lost deals in red", "highlight deals above 10,000 in green", "shade the spending column from white to red", "colour the row when the invoice is overdue".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: deals
    fields:
      - { id: 1, name: company, type: single-line-text }
      - { id: 2, name: amount, type: decimal }
      - { id: 3, name: stage, type: single-select, options: [open, won, lost] }
    views:
      - id: pipeline
        name: Pipeline
        fields: [company, amount, stage]
        colors:
          - { when: { field: stage, operator: equals, value: lost }, color: '#fecaca' }
          - {
              when: { field: stage, operator: equals, value: won },
              color: '#16a34a',
              target: stage,
            } # one cell
          - { target: amount, scale: { min: '#ffffff', max: '#ff0000' } } # add mid for a third colour
```

## Constraints on colour rules

- `when` is written as a view filter, and `color` is a `#rrggbb` fill. `target` colours one cell instead of the row.
- For a row, the first rule that holds wins; for a cell, the first rule targeting that field. A record no rule matches keeps the grid's usual look.
- Every grid that shows the view draws its colours. Each record of `GET /api/tables/{table}/views/{view}/records` carries them as `_colors: { row, cells }`. The grid draws the text over a fill in black or white, whichever stays legible.
- A rule whose condition reads, or whose target is, a field the reader may not read (or reads masked) is skipped for her. A public view's visitor reads only the view's `fields`.
- A view holds at most 20 rules.
- A `query` view, a rule reading a field the table lacks, and a rule colouring a field the view does not show are refused at load, naming the view.

## Constraints on colour scales

- A scale shades each cell of a number column by where its value sits between two ends, as a spreadsheet shades its highest and lowest figures.
- `from` and `to` set the values the ends sit at. Left out, they are the lowest and highest value the reader may read, across every page. A value past an end takes that end's colour, and an empty value is not filled.
- A scale on a field the reader may not read, or reads masked, is not drawn for her.
- A target that is not a number, integer, decimal, currency, percentage, duration or rating field is refused at load, and so is a `from` not lower than its `to`.
- When `from` equals `to`, every value takes `min`.
- Colours a person sets on cells herself: **Cell Colours Set by Hand**.

## Prove it live

`GET /api/tables/deals/views/pipeline/records` answers a lost deal with `_colors.row` `#fecaca`, and each `amount` cell with a fill between white and red.

<!-- sovrium:options ViewColorRuleSchema -->

<!-- sovrium:options ViewColorScaleSchema -->
