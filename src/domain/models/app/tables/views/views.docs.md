# Views

> Declared ways of looking at a table: declarative filters, sorts, grouping and column selection, or a raw SQL query.

Use when the person asks: "a saved view of the active high-priority tasks", "open the grid sorted newest first", "group the tasks by status", "only show title, status and owner in this view".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [active, done] }
      - { id: 3, name: priority, type: single-select, options: [low, high] }
      - { id: 4, name: owner, type: single-line-text }
    views:
      - id: active_high_priority
        name: Active, high priority
        isDefault: true # what a grid opens on
        section: Triage # a heading in the grid's Views switcher
        filters:
          and:
            - { field: status, operator: equals, value: active }
            - { field: priority, operator: equals, value: high }
        sorts: [{ field: created_at, direction: desc }]
        fields: [title, status, priority, owner]
        groupBy: { field: status, direction: asc }
```

## Constraints on a view

- A view is a named filter, sort, grouping and column choice over a table. You declare it under the table's `views`; readers never create one. Pages, the records API and the console can all show it.
- A view with a text id or a `query` is stored as a database view under its id. The id must differ from every table name and every other table's views; `sovrium validate` names a clash.
- Two views marked `isDefault: true`, or two with the same id, stop the boot.
- A view's `fields` may list a `button` field, and a grid of the view draws the button.
- Conditions, the reader's own rows and relative dates: **View Filters**. Binding a view to a page: **Showing a View on a Page**. A raw SQL view: **SQL Views**. Who may open a view: **View Access and Feeds**. Row and cell colours: **Colours**.

## Constraints on sorting, grouping and sections

- `sorts` is ordered, so a second entry breaks the first one's ties.
- `groupBy` orders the groups by its `direction`. `collapsed` draws them closed, and `thenBy` nests up to two more levels.
- Naming the same field at two group levels is refused.
- A view may group by a field its `fields` leaves out; the grid draws no column for it. Someone who reads the table gets the groups, and that field in each row unless `?fields=` narrows them.
- A reader the view alone lets in, a visitor on a public view for one, gets such a view ungrouped. To group it for her, add the field to `fields`: she then also sees that field and its values, under its own `read` rule.
- `section` (1 to 60 characters) groups views under a heading in the grid's Views switcher. Views without one come first. A section restricts nothing, and a reader sees one only when she may open at least one of its views.

## Prove it live

`GET /api/tables/tasks/records?view=active_high_priority` lists only active, high-priority tasks, newest first; the grid of `tasks` opens on that view.

<!-- sovrium:options ViewSchema depth=1 -->

<!-- sovrium:options ViewSortSchema -->

<!-- sovrium:options ViewGroupBySchema -->
