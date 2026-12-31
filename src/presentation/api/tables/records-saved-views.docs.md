# Saved Views over the API

> Read a table through one of its saved views: its stored filters and sorts on the list route, or the whole view on its own route.

Use when the person asks: "get the Active Tasks view from my script", "the API should return what my view shows", "reuse the view's filter in my integration", "why does my view's grouping not come back".

## Operation

`?view=` on the records list applies a view's stored filters and sorts, by id or name. To apply the whole view, fields and grouping included, read `GET /api/tables/:tableId/views/:viewId/records`; every page component bound to the view reads it.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/tasks/records?view=active-tasks"
curl -b cookies.txt "http://localhost:3000/api/tables/tasks/views/active-tasks/records?limit=20"
```

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [todo, in_progress, done] }
      - { id: 3, name: priority, type: integer }
    views:
      - id: active-tasks
        name: Active Tasks
        filters: { and: [{ field: status, operator: in, value: [todo, in_progress] }] }
        sorts: [{ field: priority, direction: desc }]
```

## Constraints on `?view=`

- `filter` is **merged** with the view's filter using `and`: a request can only narrow. `sort` **replaces** the view's sort when present.
- The view's `fields` and `groupBy` are **ignored** on the list route.

## Constraints on the view records route

- It takes `page`, `limit`, `sort`, `q`, `aggregate`, a narrowing `filter`, and `fields` intersected with the view's list. It ignores `groupBy`: the view owns its grouping. If you may not read a grouping field, or the table refuses you and the view does not list it, you get the view ungrouped.
- Its `aggregate` and `numerator`/`denominator` count the rows the view returns; a column the view does not list answers `404`.
- A `filter` or `sort` on a column the view does not list answers `404`, as one the table lacks or you may not read; a search skips such a column. Deleted rows are never included.
- An unknown view, a table with no views, or a view you may not open answers `404`. A view with a grant opens on that grant; one without opens on the table's read.
- A public view needs no session. A reader whose list of the table admits no row gets `404`.
- A view definition (`GET /api/tables/:t/views`, `…/views/:v`, or `views` in `GET /api/tables/:t`) lists only the fields, conditions, sorts and grouping you may read. When the table refuses you, it names only the fields the view lists, or every field you may read if it lists none. A numeric view id stays a number.

## Prove it live

Both calls answer only `todo` and `in_progress` tasks, highest priority first; adding `&filter=status:done` to the first answers none.
