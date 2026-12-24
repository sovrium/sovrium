# Kanban Boards

> The `kanban` component: records in columns by a choice field, cards a reader drags from one column to another, and what each card shows.

Use when the person asks: "show the tasks as a board by status", "let me drag a deal to the next stage", "put the assignee and the due date on each card", "open the ticket when I click its card".

## Operation

`add_page` with `pattern: board` makes a page holding a `kanban`, one column per option of the choice detail named in `by`:

```bash
sovrium op add_page --json '{"pattern": "board", "entity": "Tasks", "by": "Status"}'
```

Refused: a `by` that is not a choice detail; with no `by`, the first choice detail is used, and an entity without one is refused until a choice detail is added. The card's content, a drop hook or totals have no operation yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [todo, doing, done] }
      - { id: 3, name: assignee, type: single-line-text }
      - { id: 4, name: due_date, type: date }
      - { id: 5, name: photo, type: single-attachment }
pages:
  - name: board
    path: /board
    components:
      - type: kanban
        dataSource: { table: tasks }
        kanbanGroupBy: { field: status }
        drag: { enabled: true }
        card:
          coverImage: '$record.photo'
          children: [{ type: text, content: '$record.title' }]
          footer: [
              { field: assignee, format: avatar },
              { field: due_date, format: short-date, label: Due },
            ] # reads "Due: Apr 30"
          onClick: { type: navigate, path: '/tasks/$record.id' }
```

<!-- sovrium:options type:kanban depth=3 -->

## Constraints on the board

- A column is headed by its option's `label`, in the page language. A dragged card's move is saved.
- To show the same records as a grid too, declare a `table` beside the board. For search, add a `search-input` publishing `param: q` on the board's channel.
- Columns, totals, drop hooks and swimlanes: **Kanban Columns and Drops**. Colours: **Colouring Records by a Field**.

## Constraints on the card

- `card.children` draws the body: `text`, `badge`, `avatar`, `image`, `qr-code`, or a `container` grouping them.
- `card.footer` items take `{ field, format, label }`, `format` being `relative-date`, `short-date`, `avatar`, `badge`, `text` or `currency`.
- Refused at boot: a data component (a list, a table, a chart) in `card.children`. Link to a page that shows it. A template placed with `$ref` that holds one draws without it, with a warning naming where it is placed, even inside a `flex`; it is refused from 0.52.0.
- A template placed with `$ref` draws in every card, its variables filled from that card's record.
- `visibility.record` on a card child is read against each card's record. Every other gate (`roles`, `when`, `capability`) is judged once for the reader: a child it excludes is on no card.
- `onClick` takes `{ type: navigate, path }` or `{ action: openSheet, component }`; with `openSheet` the address names the opened record, so the card is a link. Refused: any other `onClick`. Put richer actions in the sheet's footer.
- A `navigate` path pointing to another site or a script does nothing. A relationship with a `displayField` prints its label in text, and its id in a path.
- A cover shows the first image of an attachment field. A file that is not an image is never a cover.

## Prove it live

Open `/board` and drag a card from "todo" to "doing": it stays there after a reload.
