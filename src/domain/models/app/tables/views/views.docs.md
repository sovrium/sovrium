# Views

> Declared ways of looking at a table: declarative filters, sorts, grouping and column selection, or a raw SQL query.

A view is a named filter, sort, grouping and column choice over a table. You declare it under the table's `views`; readers never create one. Pages, the records API and the console can all show it.

```yaml
views:
  - id: active_high_priority
    name: Active, high priority
    isDefault: true # what a grid opens on
    filters:
      and:
        - { field: status, operator: equals, value: active }
        - { field: priority, operator: equals, value: high }
    sorts:
      - { field: created_at, direction: desc }
    fields: [title, status, priority, assigned_to]
    groupBy: { field: status, direction: asc }
```

A view written as a raw `query` instead is for your own SQL clients only: see [SQL mode](#sql-mode).

:::details When a view is refused at load

- A view with a text id or a `query` is stored as a database view under its id. The id must differ from every table name and every other table's views; `sovrium validate` names a clash.
- Two views marked `isDefault: true`, or two with the same id, stop the boot.

:::

## Filters

A filter is one condition, or an `and` / `or` group of conditions, and groups nest.

```yaml
filters:
  or:
    - { field: priority, operator: equals, value: high }
    - { field: priority, operator: equals, value: urgent }
```

A `value` may name the reader, `$currentUser.id` or `$currentUser.role`, alone or in an `in` / `notIn` list. Each reader then gets her own rows, so a "Mine" view works for everyone:

```yaml
views:
  - id: mine
    name: Mine
    filters:
      or:
        - { field: owner, operator: equals, value: $currentUser.id }
        - { field: collaborators, operator: contains, value: $currentUser.id }
```

An admin is narrowed too. A visitor without an account matches no such condition.

A `value` may also be a relative date, such as `$today`, `$today+7d`, `$startOfMonth` or `$now-1h` (see **Relative Dates**). It is resolved each time the view's rows are read, wherever they are read.

:::details How some operators read values

- `isEmpty` and `isNotEmpty` take no `value`. Empty means NULL, an empty text, list or object. `0`, `false`, a blank space, `{"a": null}` and `[null]` are values.
- Against a checkbox, `true`, `1`, `"true"`, `"1"` and `"t"` mean ticked, and their opposites unticked. Prefer `true` and `false`.
- Against a `date` field, an instant (`2026-11-11T10:00:00Z`) reads as its day. Write the day itself where you can.
- `notIn` keeps records whose value is none of the list. A record with no value is kept by neither `in` nor `notIn`. A `null` in the list matches nothing.
- `contains` on a multi-person `user` field matches a whole person (`usr-ada` does not match `usr-ada-2`). On text it matches part of the text, ignoring case.
- Lookup, rollup and count `filters` read values the same way.
- The copy of the view the database holds has no reader, so a `$currentUser` condition matches no row there. It reads a relative date against the database's own clock: in the instance's time zone on PostgreSQL, in UTC on SQLite, which has no named zones.
- A value that starts like a relative date and is not one (`$today+1m`) matches no record, and `sovrium validate` warns about it.

:::

## Sorting and grouping

`sorts` is ordered, so a second entry breaks the first one's ties. `groupBy` orders the groups by its `direction`. `collapsed` draws them closed, and `thenBy` nests up to two more levels.

:::details Grouping limits

- Naming the same field at two group levels is refused.
- A view grouped by a field its `fields` leaves out still serves that field for its groups; the grid draws no column for it.

:::

## Showing a view on a page

A `table`, `kanban`, `event-calendar`, `gallery`, `carousel`, `list`, `chart`, `kpi`, `map` or `tree` binds to a view through `dataSource`, and so does a page's own `dataSource`. The view's filters, sorts, grouping and `fields` apply on the server:

```yaml
tables:
  - name: tasks
    views:
      - id: open_by_stage
        name: Open tasks by stage
        filters: { and: [{ field: done, operator: isFalse, value: false }] }
        fields: [title, stage, owner, due_date]
pages:
  - name: tasks
    path: /tasks
    components:
      - type: table
        dataSource: { table: tasks, view: open_by_stage }
      - type: kanban
        dataSource: { table: tasks, view: open_by_stage }
        kanbanGroupBy: { field: stage } # how it draws stays on the component
```

Bound to the table instead, a component may narrow it with its own `dataSource.filter` and `dataSource.sort`. A reader's own search, filter and sort last for her visit only.

:::details When a binding is refused

- A `filter`, `sort` or `fields` beside `view` is refused: the view owns them.
- A binding to a view written as a `query` is refused.
- A `mode: single` binding whose `param` names a field the view leaves out can never find a record. On a page's own `dataSource` it is refused at load. On a component it loads with a warning, and is refused from 0.50.0. Add the field to the view's `fields`, or address the record by its id.

:::

:::details What a reader sees through a view

- Every road reads through the view: a list drawn from `children`, a list or a page in `mode: single`, a filter bar's channel. A row or field it leaves out never reaches a reader, even one the table admits.
- In `mode: single`, a record the view leaves out answers 404, as a missing record does.
- A `param` naming a field, such as `slug`, matches through the view: a visitor opens a record by its slug when the view serves the slug, even if the table keeps it from her.
- A reader the view does not admit gets none of its records. A page whose own `dataSource` names the view answers her 404.
- A filter bar's conditions narrow the view's rows. A condition on a field the view leaves out is ignored.
- A list with no `pagination` shows at most the view's first 100 rows. Add `pagination` to reach the rest.

:::

## Sections in the Views switcher

`section` (1 to 60 characters) groups views under a heading in the grid's Views switcher. Views without one come first. A section restricts nothing, and a reader sees one only when she may open at least one of its views.

A view's `fields` may list a `button` field, and a grid of the view draws the button.

## SQL mode

For reporting a filter cannot express, write a raw `query`. Add `materialized: true` to store its result: see [Materialized views](/en/docs/table-materialized-views).

```yaml
views:
  - id: monthly_revenue
    name: Monthly Revenue
    query: >
      SELECT date_trunc('month', created_at) AS month, SUM(amount) AS revenue
      FROM orders GROUP BY 1 ORDER BY 1
    materialized: true
```

Nothing in the app serves a query view's rows, since its output carries no row rules or field grants. To show a figure to readers, bind a `kpi` or `chart` to the table or a declarative view.

The database runs the query with the app's own connection role, so anyone who can read the database can read its rows. Connect with a role that reaches only what the app needs.

:::details When a query is refused or behaves differently

- One statement only. A second statement, or a parameter such as `?` or `:name`, is refused: write the value itself.
- `sovrium validate` reads it with the engine it will run on. With no `DATABASE_URL`, it reads with SQLite's rules and prints a `Warning:` line for anything only PostgreSQL would refuse.
- A query is passed as written: `date_trunc` above is PostgreSQL-only SQL.
- A query view takes no `permissions` and no `feed`. A page component, page button, graph source or link selection naming it is refused. The API answers it as a view the table does not declare.
- On SQLite, `materialized` creates a plain view and its refresh does nothing.

:::

## Who may see a view

A view inherits the table's `read` unless it declares its own grant, which can also open it to visitors. See **View Access and Feeds**, which also covers publishing a view to a spreadsheet.

## Colours

A view can colour its rows and cells: see [Colours](/en/docs/table-colors).

## Configuration

<!-- sovrium:options ViewSchema depth=1 -->

<!-- sovrium:options ViewFilterConditionSchema -->

<!-- sovrium:options ViewSortSchema -->

<!-- sovrium:options ViewGroupBySchema -->
