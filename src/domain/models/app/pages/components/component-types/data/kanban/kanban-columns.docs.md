# Kanban Columns and Drops

> The columns of a `kanban` board: counts and totals in each header, folded and sized columns, a question after a drop, and swimlanes.

Use when the person asks: "show the total value of each stage", "ask for the amount when a deal is won", "fold the Lost column", "split the board by team".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: deals
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: stage, type: single-select, options: [Lead, Won, Lost] }
      - { id: 3, name: amount, type: currency, currency: EUR }
      - { id: 4, name: team, type: single-select, options: [North, South] }
pages:
  - name: pipeline
    path: /pipeline
    components:
      - type: kanban
        dataSource: { table: deals }
        kanbanGroupBy:
          field: stage
          aggregate: { field: amount, function: sum } # each stage's pipeline value
          collapsed: [Lost]
          columnSizing: fill # columns share the board's width from md up
          columnWidths: { Won: 6rem, Lost: 6rem }
        swimlanes: { field: team } # stage across, team down
        drag:
          onDrop:
            - when: { value: Won }
              action: { action: openSheet, component: deal-won }
      - type: sheet
        id: deal-won
        props: { title: Deal won }
        children:
          - type: form
            dataSource: { table: deals, mode: single, param: id }
```

## Constraints on counts and totals

- Each header counts the records of that column the reader may read, over the whole table. A board bound to a `view` shows a count, and its `aggregate`, only once it holds every card the view answers.
- A field with declared options draws every option in order, plus a column for records with no value. A field with open values draws its first columns in the order a list sorts it, capitals ignored, then "Showing 50 of 312 columns".
- A count follows the reader's own moves and deletes before the server answers, and goes back with the card if refused. Narrowed by a filter or a search, or over open values, counts are read again once the change is saved.
- `aggregate` is `sum`, `avg`, `min` or `max` of a number, currency or percentage field, or `count`. Refused at boot: a field the table does not declare. Values that are not numbers are skipped; an empty column totals zero and shows no average.

## Constraints on columns and lanes

- `collapsed` lists columns that start folded; columns fold only on a board without `swimlanes`.
- A shared column never gets narrower than 12rem; the board scrolls sideways. Below `md`, `columnWidths` has no effect.
- `swimlanes: { field }` draws one lane per value, each with the full set of columns. `showEmpty` (on by default) draws empty lanes, `collapsed` names lanes that start closed. Refused by `sovrium validate`: a lane field the table does not have.
- Records with an empty lane field collect under « Uncategorized », renamed by `sovrium.kanban.uncategorized`.

## Constraints on drops

- `drag.onDrop` entries name a column `value` and an `openSheet` or `fill` action. The move is saved first, then the entry runs with the moved card as `$record`.
- A move the table refuses puts the card back and shows the reason. A failed save runs no entry.

## Prove it live

Drag a deal to "Won" on `/pipeline`: the "Deal won" sheet opens on that deal, and the Won header's total grows by its amount.
