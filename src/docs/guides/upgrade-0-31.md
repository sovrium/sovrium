# Upgrade to 0.31: grids and views

> Sovrium 0.31 moves views to the table: a grid no longer switches to a board, calendar or gallery, and its toolbar's view, column, density and grouping menus go.

Use when the person asks: "views is refused on my table component since 0.31", "where did the view switcher go?", "kanbanGroupBy is refused on my table", "my readers' saved views disappeared".

## Operation

No operation ships for this yet: edit the config below. Readers' saved views are deleted at the first start of 0.31: export them first if you need them.

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [todo, done] }
    views: [{ id: by-status, name: By status, groupBy: { field: status } }]
pages:
  - name: tasks
    path: /tasks
    components:
      - { type: table, dataSource: { table: tasks, view: by-status } }
      - { type: kanban, dataSource: { table: tasks }, kanbanGroupBy: { field: status } }
```

## Upgrading from 0.30 to 0.32: the grid component

| Removed                                                               | Replace with                                                                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `views` on a `table` (the grid / board / calendar / gallery switcher) | A `kanban`, `calendar` or `gallery` component beside the grid, each with its own `dataSource`                   |
| `viewLabels` on a `table`                                             | Nothing: there is no switcher to label; give each component its own heading                                     |
| `kanbanGroupBy` on a `table`                                          | `kanbanGroupBy` on a `kanban` component bound to the same table or view                                         |
| `dateField` on a `table`                                              | `dateField` on a `calendar` component bound to the same table or view                                           |
| `groupBy` on a `table`                                                | `groupBy` on one of the table's `views[]` (it now takes `thenBy` and `collapsed`), bound with `dataSource.view` |

## Upgrading from 0.30 to 0.32: the grid toolbar

| Removed                                         | Replace with                                               |
| ----------------------------------------------- | ---------------------------------------------------------- |
| `toolbar.viewSwitcher`                          | Separate `kanban`, `calendar` or `gallery` components      |
| `toolbar.views` (the saved-views menu)          | One of the table's `views[]`, bound with `dataSource.view` |
| `toolbar.columnToggle`                          | The grid's `columns`, or the `fields` of the view it binds |
| `toolbar.density`                               | The grid's `rowHeight`                                     |
| `toolbar.groupBy` (the runtime group-by picker) | `groupBy` on one of the table's `views[]`                  |

## Prove it live

Open `/tasks`: the grid groups rows by status, and the board beside it shows one column per status.
