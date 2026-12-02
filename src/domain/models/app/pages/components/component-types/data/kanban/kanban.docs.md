# Kanban Boards

> The `kanban` component (records grouped into columns by a field value, with drag-and-drop between them) and the colour rules the record views share.

A `kanban` board places each record in the column its `kanbanGroupBy` field names. A reader drags a card to another column, and the move is saved. Reference: shadcn/ui Card.

```yaml
tables:
  - name: tasks
    fields:
      - { name: title, type: single-line-text }
      - { name: status, type: single-select, options: [todo, doing, done] }
      - { name: assignee, type: single-line-text }
      - { name: due_date, type: date }
pages:
  - name: Board
    path: /board
    components:
      - type: kanban
        dataSource: { table: tasks }
        kanbanGroupBy: { field: status }
        drag: { enabled: true }
        card:
          children: [{ type: text, content: '$record.title' }]
          footer: [{ field: assignee, format: avatar }, { field: due_date, format: short-date }]
```

A column is headed by its option's `label`, in the page language. To show the same records as a grid too, declare a `table` beside the board. For search, add a `search-input` publishing `param: q` on the board's channel.

## The card

`card.children` draws the card body: `text`, `badge`, `avatar`, `image`, `qr-code`, or a `container` grouping them. `card.footer` lists `{ field, format, label }` items, where `format` is `relative-date`, `short-date`, `avatar`, `badge`, `text` or `currency`.

```yaml
- type: kanban
  dataSource: { table: tickets }
  kanbanGroupBy: { field: status }
  card:
    coverImage: '$record.photo'
    colorField: priority # on a board, the colour key lives under card
    children:
      - { type: text, content: '$record.title' }
      - type: badge
        content: Priority
        visibility: { record: { field: flag, eq: hot } } # only on hot tickets
    footer: [{ field: due, format: short-date, label: Due }] # reads "Due: Apr 30"
    onClick: { action: openSheet, component: ticket-sheet }
```

`visibility.record` on a card child is read against each card's record. Every other gate (`roles`, `when`, `capability`) is judged once for the reader: a child it excludes is on no card.

`onClick` takes `{ type: navigate, path }` or `{ action: openSheet, component }`. With `openSheet`, the address names the opened record, so the card is a link. A relationship with a `displayField` prints its label in text, and its id in a path.

:::details When a card is refused or shows less

- A data component (a list, a table, a chart) in `card.children` is refused at boot. Link to a page that shows it.
- Any `onClick` other than `navigate` or `openSheet` is refused. Put richer actions in the sheet's footer.
- A `navigate` path pointing to another site or a script does nothing.
- A top-level `colorField` on a kanban is accepted and ignored. Write `card.colorField`.
- A cover shows the first image of an attachment field. A file that is not an image is never a cover.

:::

## After a drop

`drag.onDrop` asks for what a column needs once a card lands in it: the amount when a deal is won, the reason when it is lost. Each entry names a column `value` and an `openSheet` or `fill` action. The move is saved first, then the entry runs with the moved card as `$record`.

```yaml
- type: kanban
  dataSource: { table: deals }
  kanbanGroupBy: { field: stage }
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

A move the table refuses puts the card back and shows the reason. A failed save runs no entry.

## Column totals and folding

`kanbanGroupBy.aggregate` prints a figure in each column header: `sum`, `avg`, `min` or `max` of a number, currency or percentage field, or `count`. `collapsed` lists the columns that start folded.

```yaml
- type: kanban
  dataSource: { table: deals }
  kanbanGroupBy:
    field: stage
    aggregate: { field: amount, function: sum } # each stage's pipeline value
    collapsed: [Lost]
    columnSizing: fill # columns share the board's width from md up
    columnWidths: { Won: 6rem, Lost: 6rem }
```

:::details Totals and widths that surprise

- An `aggregate` field the table does not declare is refused at boot. Name a field of the table.
- `sum`, `avg`, `min` and `max` skip values that are not numbers. An empty column totals zero and shows no average.
- Columns fold only on a board without `swimlanes`.
- A shared column never gets narrower than 12rem; the board scrolls sideways instead. Below `md`, `columnWidths` has no effect.

:::

## Swimlanes

`swimlanes: { field }` adds a second axis: `status` across, `team` down. `showEmpty` (on by default) draws empty lanes, and `collapsed` names lanes that start closed. Records with an empty lane field collect under « Uncategorized », which `sovrium.kanban.uncategorized` renames.

:::details Swimlanes are not drawn yet

- `swimlanes` validates, and `sovrium validate` refuses a lane field the table does not have. The board still draws a flat row of columns.

:::

## Colouring records by a field

`kanban`, `event-calendar` and `timeline` colour a record by a field's option colours. The key is `card.colorField` on a kanban, `colorField` on an event calendar and `props.colorField` on a timeline. Only `single-select`, `multi-select` and `status` fields carry option colours.

```yaml
tables:
  - name: tasks
    fields:
      - name: priority
        type: single-select
        options:
          - { value: urgent, color: '#DC2626' }
          - { value: normal, color: '#2563EB' }
```

Text on a coloured card stays readable: Sovrium picks black or white to contrast with the fill.

:::details When a record gets no colour

- A value with no declared colour leaves a kanban card plain. A calendar or a timeline gives it a fixed palette hue per value.
- A `multi-select` record holding two or more options takes no colour.
- `colorField` is not validated. A misspelled field silently draws no colour. Check the name if colours do not appear.

:::

<!-- sovrium:options type:kanban depth=3 -->
