# Searching and Paging a Grid

> A search box and filters composed beside a `table`, its page size and paging style, and the arrangement a reader finds again on her next visit.

Use when the person asks: "add a search box above the candidates", "show 50 rows per page", "load more rows as I scroll", "remember how I arranged the columns".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: candidates
    fields: [{ id: 1, name: name, type: single-line-text }]
pages:
  - name: candidates
    path: /candidates
    components:
      - type: search-input
        publishes: { bindTo: candidates-search, param: q }
      - type: table
        dataSource: { table: candidates, bindTo: candidates-search, sharedFilter: {} }
        pagination: { pageSize: 50, style: loadMore } # appends pages instead of numbering them
```

## Constraints on search and filters

- A grid draws no search box or filter of its own: compose them on the page, publishing on a channel the grid reads with `dataSource.bindTo` and `sharedFilter: {}`. The library block `block/data-table-toolbar` adds the usual set.
- Refused: `toolbar` or `search` on a `table`.
- A grid needs no refresh button: it follows its table for a signed-in reader.
- Over a server-paged read endpoint, only the columns the endpoint lists in its `sortKeys` sort.

## Constraints on paging

- `pagination` shows 25 rows a page; the reader can switch a numbered grid to 50 or 100. `style: loadMore` or `infinite` appends pages instead.
- A page holds at most 100 rows. Refused: a larger `pageSize`. `dataSource.limit` caps the rows in all.
- Under `loadMore` and `infinite`, a filter using `between`, `doesNotContain` or `isNoneOf` narrows only the loaded rows, `equals` is case-sensitive, and pages already shown are not read again when the table changes, until the sort, filters or search change or the page reloads.

## Constraints on the kept arrangement

- A signed-in reader finds the grid as she left it, on any device: shown columns, their order and widths, row height, grouping, header sort and page size, per page and per grid, while the grid's `props.id` and the page `path` stay the same. **Reset view** forgets it.
- Never kept: a grid's own filters, the search term and a switcher's view. A filter bar's conditions are kept.
- A visitor keeps his arrangement for the visit only.

## Prove it live

Type a name in the search box on `/candidates`: the grid narrows to matching rows, and **Load More** appends the next 50.
