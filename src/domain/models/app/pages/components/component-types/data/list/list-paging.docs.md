# Paging and Grouping a List

> How many rows a `list` draws at a time, its Load More, infinite or numbered paging, the groups of a view, and a list inside each row.

Use when the person asks: "show five items, then a Load More button", "load more as I scroll", "group the lessons by section", "show each team with its members under it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: lessons
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: section, type: single-line-text }
    views:
      - id: by_section
        name: By section
        groupBy: { field: section, direction: asc }
pages:
  - name: course
    path: /course
    components:
      - type: list
        dataSource:
          table: lessons
          view: by_section
          pagination: { pageSize: 5, style: loadMore } # five lessons, then Load More
        listDisplay: { itemTemplate: { title: $record.title } }
```

## Constraints on paging

- `dataSource.limit` sets the page size. `loadMore: button` adds a **Load More** button; `loadMore: infinite` loads the next page as the reader scrolls. `maxItems` caps how many rows are drawn, not how many are read.
- A binding with no `limit` pages from `dataSource.pagination` (`pageSize`, `style: loadMore` or `infinite`). When both are declared, `limit` is the page size and `pagination` is ignored.
- A `numbered` pagination draws no page controls on a list over an item template: it draws every record. Use `loadMore` or `infinite`.
- No **Load More** button: on a `dataSource.system` binding it needs `totalKey` and an endpoint that answers a number there; a list at its `maxItems` cap hides it (lower `dataSource.limit` to read fewer).
- Rename the words under `sovrium.list.pagination`, `sovrium.list.page`, `sovrium.list.previousPage`, `sovrium.list.nextPage`, `sovrium.list.loadMore` and `sovrium.list.loaded`.

## Constraints on a list drawn from `children`

- Each paged list has its own address parameter, `<id>.page` (the list's `id`). Page numbers and Load More are links, so they work without JavaScript; with it, only the list is redrawn.
- A numbered list shows the page named; Load More and infinite lists show every page up to it, so reloading or sharing the address keeps what was shown.
- Changing a filter on the list's channel returns it to its first page. A page number that is malformed, over 10,000 or past the last record shows the first page.
- A row may hold another list, such as each team's members; its `filter` reads the outer row with `value: $record.id`.

## Constraints on groups

- Bound to a view with a `groupBy`, a list draws a header per group, with its count. A list has no `groupBy` of its own.
- Only the view's first grouping level is drawn. `collapsed: true` on the view starts every group closed.

## Prove it live

Open `/course`: a header per section with its count, five lessons, and **Load More** adds the next five.
