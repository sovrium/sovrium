# Data Binding

> Bind a page or component to a table with `dataSource`: filters, sorts and pagination, and how many rows a list shows.

Use when the person asks: "show the open tasks, newest first", "list only this month's invoices", "25 clients per page", "hide archived projects from the list".

## Operation

`add_page` with `pattern: list` draws a table's records on a new page; `add_summary` shows a count, total or average:

```bash
sovrium op add_page --json '{"pattern": "list", "entity": "Tasks"}'
```

A filter, a sort or paging on a component has no operation yet: edit the config.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [open, archived] }
      - { id: 3, name: created_at, type: created-at }
pages:
  - name: tasks
    path: /tasks
    components:
      - type: table
        dataSource:
          table: tasks
          filter: [{ field: status, operator: neq, value: archived }] # conditions combine with AND
          sort: [{ field: created_at, direction: desc }]
          pagination: { pageSize: 25, style: numbered }
```

<!-- sovrium:options DataSourceSchema depth=2 -->

## Constraints on filters

- `eq` / `neq`: equal, not equal; with a list, any of its values. `gt`, `gte`, `lt`, `lte`: greater or less than, or equal.
- On a field holding several values, `eq` and `in` match any of them, `neq` leaves out records holding one of them and records with none. On many-to-many, `neq` also keeps a record with no link.
- `contains` / `startsWith`: text containing or starting with the value, ignoring case. `in`: one of an array, such as a `$currentUser` list. `between`: `[low, high]`, both ends included.
- `isEmpty` / `isNotEmpty`: no value (null, empty text, empty list or object), or a value; write no `value` key. On a one-to-many link: no linked record the reader may read, or at least one.
- A value may be a relative date such as `$today+14d` (**Relative Dates**).
- For OR, declare a view on the table and read through it (**Reading Through a View**), or use two components.
- On a relationship, `eq` and `in` match the linked record's id, `contains` its display value.
- A `$record.<field>` or `$param.<name>` that resolves to nothing matches no record.
- A value the column cannot hold (a word against a number, a date or a relationship, `contains` on a number) matches nothing. In an `in` list, only those values are dropped.
- `neq` with a list also leaves out records with no value. `value: ''` compares with the empty text.

## Constraints on rows shown

- `pagination.pageSize` is required with the block; `style` is `numbered` (default), `loadMore` or `infinite`.
- Without `pagination` or `limit`, a list shows at most 1,000 rows, and a list inside another list's rows at most 100 per row. Bound to a view, a list without `pagination` shows its first 100 rows.
- When the reader may read more, the list ends with a line saying how many it shows of how many she may read.
- A `container` bound to a table with per-row `children` draws one copy per row, on the server, at most 1,000 unless `dataSource.limit` caps it. It does not follow a filter channel.
- Instead of `table`, `dataSource.system` binds a platform endpoint, a name binds a **System Sources** entry, and `dataSource: { readModel, params }` a read across several tables (**Read Models**).
- One record, search as the visitor types, and what each visitor sees: **Single Records, Search & Permissions**.

## Prove it live

`/tasks` shows 25 rows, newest first, none with status archived, and a numbered pager when there are more.

## Related use cases

- **Filter Controls on a Page**: a select or search box that narrows the table.
- **Route Values in Data**: `/projects/:id` lists that project's tasks.
