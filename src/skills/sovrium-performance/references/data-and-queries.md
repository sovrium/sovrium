# Data and queries

A page that lists records costs what its query costs, on every request: a page that reads table data is rendered fresh by design (`page-cache-and-rendering.md`). So the lever is the query — how many rows, filtered how, on which index. Manual: `sovrium docs pages/pages-data-binding`, `sovrium docs records/records-filtering-sorting`, `sovrium docs tables/table-indexes-constraints`, `sovrium docs tables/table-views`, `sovrium docs operations/database-infrastructure`.

## Contents

- [How many rows a binding reads](#how-many-rows-a-binding-reads)
- [Search](#search)
- [Refresh](#refresh)
- [Indexes](#indexes)
- [Views](#views)
- [The records API](#the-records-api)
- [The database](#the-database)

## How many rows a binding reads

| The binding declares              | It draws                                                          |
| --------------------------------- | ----------------------------------------------------------------- |
| No `pagination`, no `limit`       | Every record the visitor may read, on one page                    |
| `limit`                           | At most that many rows in all; no pager when they fit on one page |
| `pagination.pageSize` (+ `style`) | One page at a time: `numbered`, `loadMore` or `infinite`          |
| both                              | Pages of `pageSize`, counting no more than `limit` rows           |

```yaml
tables:
  - id: 1
    name: products
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: category, type: single-line-text }
pages:
  - name: catalogue
    path: /catalogue
    components:
      - type: table
        dataSource:
          table: products
          filter: [{ field: category, operator: eq, value: $query.category }]
          sort: [{ field: name, direction: asc }]
          pagination: { pageSize: 50, style: numbered }
```

- **A large table always paginates.** There is deliberately no "draw no control" style: to show everything, omit `pagination` — which on a large table is exactly the slow page.
- `pageSize` is capped at the records API's page ceiling; the data-binding article states it.
- A container repeating its children per row is drawn on the server, once per request, and draws at most `limit` rows — give it one.
- A component bound to a cursor-paginated system endpoint offers a single load-more control and no total.

## Search

`mode: search` filters across `searchFields` as the visitor types, 250 ms after the last keystroke, capped by `limit`. Where the query runs is the engine's choice: the browser when every row fits one records page of 100, the database otherwise, by word over a `fullTextSearch` field and by substring when there is none. On a large text table, mark the field `fullTextSearch: true`; read `sovrium docs search/search-overview` for the details.

## Refresh

A component bound to a table needs no refresh setting. A signed-in reader's page holds one connection, whatever the number of components, and each component reads again only what a change concerns. A visitor's page reads when it loads.

| Read                                  | Cost                                                   |
| ------------------------------------- | ------------------------------------------------------ |
| Bound to a table                      | One read on load, then one per change that concerns it |
| A `system` read with `pollIntervalMs` | One read every interval, for every open tab            |
| A `system` read without it            | One read on load, and after a write on the page        |

Give a `system` read a `pollIntervalMs` only where a stale figure hurts the reader (a queue, a run history), never as a default.

## Indexes

A table declares no index: the engine derives one per read the app declares (a view's filters, sort and grouping; a data binding's filter and sort; a row rule; retention), at most eight a table, and lists the reads left over in `sovrium advise`. Read `sovrium docs tables/table-indexes-constraints`.

```yaml
views:
  # one derived index over category then price
  - id: by_category
    name: By category
    filters: { field: category, operator: equals, value: tea }
    sorts: [{ field: price, direction: asc }]
unique:
  - { fields: [slug] } # uniqueness stays declared, and is an index already
```

- A read only an outside caller makes (an API client, a report) gets no index until it is described as a view. Without one the database reads every row to answer. [S14][S15]
- **Order is load-bearing**: an index on `[category, price]` serves a lookup on `category` alone and on both, never on `price` alone.
- Only fields a B-tree can order are indexed: never a long or rich text, a JSON, array, multi-select, attachment or geolocation field, nor a translatable one.
- `sovrium advise` lists the reads past the eighth index; with `--database` it names an older index a derived one now covers, which only slows writes.
- Confirm on the database: PostgreSQL's `EXPLAIN` or SQLite's `EXPLAIN QUERY PLAN` on the query the slow request runs shows whether the index is used.

## Views

A table's `views` save a filter, sort, projection and grouping under a name; every data component can show one.

- **Config mode** (`filters`, `sorts`, `fields`, `groupBy`) narrows what is read; `fields` keeps unneeded columns out of the response.
- **SQL mode** (`query`) is stored as a database view. `materialized: true` stores its result instead of recomputing it on each read — fast, and stale until refreshed; a migration that changes it recomputes it, and `refresh.schedule` or `sovrium refresh` between migrations. Say so when you recommend it.
- A records request with `groupBy` reads every matching row before grouping; on a large table, group in a view instead.

## The records API

- Paging is `limit` plus `offset` (or `page`), applied by the database, so a deep page costs what one page costs. Out-of-range values answer `400`, never a silent clamp.
- `fields=` returns only the columns asked for.
- Responses carry an `ETag` scoped to the caller's permissions; a matching `If-None-Match` answers `304`.
- Range and parameters: `sovrium docs records/records-filtering-sorting`.

## The database

| `DATABASE_URL`     | Engine           | Reach for it when                                                                                                            |
| ------------------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| unset, or `file:…` | SQLite, embedded | One process, modest write concurrency, zero configuration                                                                    |
| `postgresql://…`   | PostgreSQL       | Many concurrent writers, large tables, and the features that need it — on SQLite those answer `501` with `requires-postgres` |

The engine is the operator's choice. Recommend a move only with a measurement that points at the database (slow queries under concurrent writes), and read `sovrium docs operations/database-infrastructure` first: data does not move between engines by itself.
