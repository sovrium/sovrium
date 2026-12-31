# Showing a View on a Page

> Bind a table, board, calendar, gallery, list, chart or other component to a view, so the view's filters, sorts, grouping and columns apply on the server.

Use when the person asks: "show the open tasks view on the tasks page", "put the same view as a board", "open a record by its slug through the published view", "the page should only show what the view shows".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: stage, type: single-select, options: [todo, doing] }
      - { id: 3, name: done, type: checkbox }
    views:
      - id: open_by_stage
        name: Open tasks by stage
        filters: { and: [{ field: done, operator: isFalse, value: false }] }
        fields: [title, stage]
pages:
  - name: tasks
    path: /tasks
    components:
      - { type: table, dataSource: { table: tasks, view: open_by_stage } }
      - type: kanban
        dataSource: { table: tasks, view: open_by_stage }
        kanbanGroupBy: { field: stage } # how it draws stays on the component
```

## Constraints on the binding

- A `table`, `kanban`, `event-calendar`, `gallery`, `carousel`, `list`, `chart`, `kpi`, `map` or `tree` binds to a view through `dataSource`, and so does a page's own `dataSource`.
- A `filter`, `sort` or `fields` beside `view` is refused: the view owns them. Bound to the table instead, a component may narrow it with its own `dataSource.filter` and `dataSource.sort`.
- A reader's own search, filter and sort last for her visit only.
- A binding to a view written as a `query` is refused.
- A `mode: single` binding, on a page's own `dataSource` or on a component, whose `param` names a field the view leaves out is refused: no address could name a record through it. Add the field to the view's `fields`, or address the record by its id.

## Constraints on what a reader sees

- Every road reads through the view: a list drawn from `children`, a list or a page in `mode: single`, a filter bar's channel. A row or field it leaves out never reaches a reader, even one the table admits.
- In `mode: single`, a record the view leaves out answers 404, as a missing record does.
- A `param` naming a field, such as `slug`, matches through the view: a visitor opens a record by its slug when the view serves the slug, even if the table keeps it from her.
- A reader the view does not admit gets none of its records. A page whose own `dataSource` names the view answers her 404.
- A filter bar's conditions narrow the view's rows. A condition on a field the view leaves out is ignored.
- A list with no `pagination` shows at most the view's first 100 rows. Add `pagination` to reach the rest.

## Prove it live

Open `/tasks`: the table and the board list only tasks not `done`, with the columns `title` and `stage`; a done task appears on neither.
