# Data Binding

> **Feature Area**: Pages - Data Source Binding
> **E2E Specs**: `specs/pages/data-components/data-binding/`
> **Schema**: `src/domain/models/app/pages/components/data-source.ts` (the shared `DataSourceSchema` + the `SharedFilterBindingSchema` cross-component shared-filter companion), `src/domain/models/app/pages/components/system-source.ts` (the shared system rows-envelope `SystemSourceSchema`, incl. its `bindTo` / `sharedFilter` dynamic binding), `src/domain/models/app/system-sources/index.ts` (the named system-source catalog — `SystemSourceCatalogSchema` + the `{ systemSource }` shorthand)

---

## Overview

Sovrium pages can bind sections to table data using the `dataSource` configuration. This enables dynamic content that displays records from database tables, with support for filtering, sorting, pagination, single-record detail views, search mode, and permission-aware display. Data binding is the foundation for building data-driven pages that automatically reflect the current state of the database.

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-001: Table Data Source Binding

**As a** developer,
**I want to** bind a page section to a table's data,
**so that** the section dynamically renders records from that table.

### Configuration

```yaml
tables:
  - name: posts
    fields:
      - name: title
        type: single-line-text
      - name: author
        type: single-line-text
      - name: content
        type: rich-text
pages:
  - name: blog
    path: /blog
    meta:
      lang: en-US
      title: Blog
      description: Blog posts
    components:
      - type: list
        dataSource:
          table: posts
          fields:
            - title
            - author
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                      | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATA-001                  | `dataSource: { table: "posts" }` binds section to posts table                                                                                                                  | ✅     |
| APP-PAGES-DATA-002                  | `$record.*` variable references resolve to field values                                                                                                                        | ✅     |
| APP-PAGES-DATA-003                  | `fields` array selects specific fields from the table                                                                                                                          | ✅     |
| APP-PAGES-DATA-004                  | Referencing a non-existent table is refused before boot                                                                                                                        | ✅     |
| APP-PAGES-DATA-005                  | Referencing a non-existent field is refused before boot                                                                                                                        | ✅     |
| APP-PAGES-DATA-BINDING-REGRESSION   | User can complete full data binding workflow                                                                                                                                   | ✅     |
| APP-PAGES-DATA-035                  | A server-drawn section draws at most `dataSource.limit` rows, and no engine-internal attribute reaches the served page                                                         | ✅     |
| APP-PAGES-DATA-036                  | A section bound to a table draws one copy of its children per row wherever it sits on the page, nested in a container included, never its template once with unresolved tokens | ✅     |
| APP-PAGES-DATA-BINDING-REGRESSION-2 | An organiser lists the next events anywhere on a page, as many as asked                                                                                                        | [ ]    |
| APP-PAGES-DATA-050                  | A container bound to a table draws one row per record with no list marker before any row (it is a layout, not a bulleted list), including a container holding a single row     | ✅     |
| APP-PAGES-DATA-BINDING-REGRESSION-3 | A reader scans event cards and a season panel with no bullet beside any of them                                                                                                | [ ]    |

### Anywhere on the page, as many as asked (`-035`, `-036`)

A section reads at most `limit` rows, draws them wherever it sits, and ships no internal marker (DEC-203). Following a filter bar stays with `listDisplay.itemTemplate` and `gallery` (DEC-189). Pointers: `src/presentation/render/resolve/data-source-rows.ts` (the expansion walks nested containers), `internal-marker-props.ts` (strip before render).

### No bullet before a row (`-050`)

A bound container is a layout primitive, so its rows paint no marker by default. The spec reads the
computed style of each row (a marker is painted only for `display: list-item` with a
`list-style-type` other than `none`) and does not pin which element a row is: `div` rows and
`list-none` list items under a `role="list"` host both satisfy it. The `list` component is
unaffected (`-001` still counts its `li` items).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataSourceSchema`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-002: Filter & Sort

**As a** developer,
**I want to** filter and sort data source records,
**so that** I can control which records appear and in what order.

### Configuration

```yaml
components:
  - type: list
    dataSource:
      table: posts
      filter:
        - field: status
          operator: eq
          value: published
        - field: category
          operator: eq
          value: tech
      sort:
        - field: createdAt
          direction: desc
        - field: title
          direction: asc
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                                          | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATA-006                     | `filter: [{ field, operator, value }]` filters records                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATA-007                     | All operators supported: `eq`, `neq`, `contains`, `gt`, `lt`, `gte`, `lte`                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DATA-008                     | Multiple filter rules combine with AND logic                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATA-009                     | `sort: [{ field, direction }]` orders records                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATA-010                     | Multiple sort rules apply in order (primary, secondary)                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATA-FILTERSORT-REGRESSION   | User can complete full filter & sort workflow                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATA-033                     | An `isEmpty` filter, which takes no value, keeps the records whose field holds nothing (NULL and empty text alike) on a server-drawn list and on a grid                                                                                                                                                            | ✅     |
| APP-PAGES-DATA-034                     | An `isNotEmpty` filter keeps the records whose field holds a value, on a server-drawn list and on a grid                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-FILTERSORT-REGRESSION-2 | A support lead splits the queue into unassigned and assigned tickets                                                                                                                                                                                                                                               | [ ]    |
| APP-PAGES-DATA-057                     | A filter on a checkbox reads the values `1` and `0` as yes and no, listing the ticked and the unticked records on SQLite and PostgreSQL alike                                                                                                                                                                      | ✅     |
| APP-PAGES-DATA-FILTERSORT-REGRESSION-3 | A print manager lists the ticked and the open tasks of a checklist with integer filters on both engines                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATA-058                     | A `contains` filter matches the text as written: `50%` finds the half-price promotion and not the 500- or 5000-unit deals, and `a_b` finds `a_b` and not `axb`, on SQLite and PostgreSQL alike                                                                                                                     | ✅     |
| APP-PAGES-DATA-059                     | A list sorted by a count over a link that its reader reads narrowed by her grants orders the records exactly as her records list sorted by that count does, never by linked records she may not list                                                                                                               | ✅     |
| APP-PAGES-DATA-060                     | A list filtered on such a count keeps exactly the records her records list keeps for that filter                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATA-061                     | A list drawn on the server leaves out a count its reader reads narrowed, rather than the stored figure                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATA-068                     | A list drawn on the server keeps what a `startsWith` filter matches, a prefix ignoring case with `%` and `_` taken as written, and what a `between` filter matches, a range of numbers or of dates keeping both ends, on SQLite and PostgreSQL alike                                                               | ✅     |
| APP-PAGES-DATA-072                     | A list drawn on the server filtered with `eq` on a many-to-many field by the linked record's id draws the records linked to it and no other, on SQLite and PostgreSQL alike                                                                                                                                        | ✅     |
| APP-PAGES-DATA-073                     | A list drawn on the server filtered on a many-to-many field with `in` by the linked record's id, or with `contains` by its display value, draws the records the records API answers for the same filter, on SQLite and PostgreSQL alike                                                                            | ✅     |
| APP-PAGES-DATA-074                     | A list drawn on the server filtered on a many-to-many field shows its empty message on the page of a record linked to nothing, and not on the page of a record with links, on SQLite and PostgreSQL alike                                                                                                          | ✅     |
| APP-PAGES-DATA-075                     | A list filtered with eq by a relationship the record leaves empty draws its empty message and the page answers 200, on SQLite and PostgreSQL alike                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-076                     | A list filtered with neq, gt, lt, gte, lte, between or in by a relationship the record leaves empty draws nothing and the page answers 200, on SQLite and PostgreSQL alike                                                                                                                                         | ✅     |
| APP-PAGES-DATA-077                     | A list filtered with contains or startsWith by a text the record leaves empty draws nothing rather than every row, on SQLite and PostgreSQL alike                                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-078                     | A filter whose value is written as the empty text still compares with it, keeping the records whose field holds the empty text, on SQLite and PostgreSQL alike                                                                                                                                                     | ✅     |
| APP-PAGES-DATA-079                     | A filter value read from the record or the route that the column cannot hold matches nothing and the page answers 200, on SQLite and PostgreSQL alike                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-081                     | A condition holding a value its column cannot hold keeps the same items whether a page’s own list or a filter bar applies it: an `in` list keeps the values its column holds, and a relationship refuses a value no linked id can hold, on SQLite and PostgreSQL alike                                             | ✅     |
| APP-PAGES-DATA-082                     | A filter `neq` whose value is a list leaves out every record whose field holds a value of the list, and one whose field holds no value, and `eq` with a list keeps exactly the records whose field holds one of its values, as the records API answers `notIn` and `in`; a scalar value compares as that one value | ✅     |
| APP-PAGES-DATA-083                     | A filter `neq` whose value is a list keeps a record whose field holds the empty text and leaves out only one holding no value, on a list drawn on the server, on the first page an island draws and the page it reads again, and on a collection page, as the records API answers `notIn`                          | ✅     |
| APP-PAGES-DATA-084                     | A collection page filter `neq` with one value leaves out a record whose field holds no value and keeps one holding the empty text, as the list drawn on the server does                                                                                                                                            | ✅     |
| APP-PAGES-DATA-101                     | A list drawn on the server comparing a multi-select or a `user` field holding several people compares the values it holds: `eq` and `in` draw the records holding one of them, `neq` the records holding others only, and a record holding none is in no such list, on SQLite and PostgreSQL alike                 | ✅     |
| APP-PAGES-DATA-FILTERSORT-REGRESSION-5 | A member granted some of a workshop's quotes reads its client pages without a figure counting quotes he may not list                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATA-FILTERSORT-REGRESSION-4 | A shopkeeper finds the half-price promotion and one voucher code by text holding `%` and `_` on both engines                                                                                                                                                                                                       | [ ]    |

### A filter on a many-to-many field (`-072` to `-074`)

A page filter on a many-to-many relationship field matches through the field's links, with the rule the records API already applies (DEC-886): `eq` and `in` keep a record when one of its links names the given id, and `contains` keeps it when one linked record's display value holds the text. Pointers: `buildFilterCondition` in `src/infrastructure/database/table-queries/data-source-filter-condition.ts`, and `linkedRecordsFragment` in `src/infrastructure/database/table-queries/linked-records-fragment.ts`, which the records API reaches through `server-operator-fragment.ts`. A list whose rows the browser fetches reads them through the records API.

### A list under `eq` or `neq` (`-082`, `-083`)

A filter value may be a list, which `in` reads as "any of". The rule (DEC-1427): a list under `eq` reads as `in`, a list under `neq` reads as "none of" the list, and, as under a scalar `neq` and the records API's `notIn`, a record whose field holds no value is left out too. The empty text and an empty list are values: a record holding one is kept unless the list names it (`-083`). It holds wherever a page's own filter is judged: a list drawn on the server, a collection page, and the islands that read their rows from the records API (which translate it to `in` and `notIn`). A scalar value compares as one value. Pointers: `buildFilterCondition` in `src/infrastructure/database/table-queries/data-source-filter-condition.ts` and `page-collection-filter.ts` in `src/presentation/render/resolve/`.

### Matching `%` and `_` as written (`-058`)

A `contains` filter on a page data source compares the text an author writes, character for character: the LIKE wildcards `%` and `_` it may hold are matched literally, exactly as the records API's `contains` already does. So `contains: 50%` lists the labels holding `50%` and no other, and `contains: a_b` does not list `axb`. The value is always a bound parameter.

### Filtering a checkbox with a number or a word (`-057`)

A literal compared with a checkbox is read through the field's type ([DEC-471](../../../decisions.md)): `true`, `1` and `"true"` mean ticked, `false`, `0` and `"false"` mean unticked, and the comparison is yes/no against yes/no on both engines. The same reading serves the `visibility.record` gate, so the two never disagree on a checkbox.

### A filter value read from the record or the route (`-075` to `-079`)

A filter value written as a token, such as `$record.category` on a collection page or `$param.category` on a routed page, is filled in before the query runs. When the token resolves to nothing (an empty relationship, an empty text), the filter matches nothing, whatever its operator, and the list shows its empty message. When it resolves to a value the column cannot hold (the text `three` for an integer id), it matches nothing too. In both cases the page still answers 200. A value the author writes as the empty text, `value: ''`, is not a token: it still compares with the empty text (`-078`).

### Filtering on emptiness (`-033`, `-034`)

`isEmpty` and `isNotEmpty` take no `value`; empty is the one rule every surface shares — a value that is missing, NULL, the empty string, an empty list (`[]`) or an empty object (`{}`), and nothing else (`0`, `false`, a blank space, `{"a": null}` and `[null]` are values) — on both dialects (DEC-200): table views, collection pages, the presence flags and automation conditions read it the same way. Pointers: `buildFilterCondition` in `src/infrastructure/database/repositories/tables/data-source-repository-live.ts`, and the grid's operator translation in `src/presentation/islands/data-table/use-data-table-query.ts`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataSourceSchema`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-003: Pagination

**As a** developer,
**I want to** paginate data source results,
**so that** large datasets are displayed in manageable chunks.

### Configuration

```yaml
components:
  - type: list
    dataSource:
      table: posts
      filter:
        - field: status
          operator: eq
          value: published
      sort:
        - field: createdAt
          direction: desc
      pagination:
        pageSize: 10
        style: numbered
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                 | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-011                   | `pagination: { pageSize: 10 }` limits records per page                                                                                                                                    | ✅     |
| APP-PAGES-DATA-012                   | `style: "numbered"` renders numbered page navigation                                                                                                                                      | ✅     |
| APP-PAGES-DATA-013                   | `style: "loadMore"` renders a load more button                                                                                                                                            | ✅     |
| APP-PAGES-DATA-014                   | Pagination works combined with filter and sort                                                                                                                                            | ✅     |
| APP-PAGES-DATA-089                   | A list drawn from `children` with `style: loadMore` appends the next page below the first when the reader presses Load more, and the button leaves once every record is shown             | ✅     |
| APP-PAGES-DATA-090                   | A list drawn from `children` with `style: numbered` shows the second page in place of the first when the reader presses page 2, and marks page 2 as the current one                       | ✅     |
| APP-PAGES-DATA-091                   | A list drawn from `children` with `style: infinite` draws no page numbers, appends the next page when the reader scrolls to its end, and keeps a Load more control the keyboard can reach | ✅     |
| APP-PAGES-DATA-092                   | A list drawn from `children` with `dataSource.limit` and `listDisplay.loadMore: button` draws a Load more button that appends the next records, as a list drawn from `itemTemplate` does  | ✅     |
| APP-PAGES-DATA-093                   | A list drawn from `listDisplay.itemTemplate` with `dataSource.pagination` draws one page of rows and its Load more button, not every record                                               | ✅     |
| APP-PAGES-DATA-094                   | A list nested in each row of a paged list reads, on every further page, the records of its own row                                                                                        | ✅     |
| APP-PAGES-DATA-095                   | Without scripts, each page number and Load more of a list drawn from `children` is a link to the page's address carrying the list's window, and the first page's address carries none     | ✅     |
| APP-PAGES-DATA-096                   | Two paged lists on one page each move through their own pages, leaving the other where it was, and Back returns a numbered list to the page it showed before                              | ✅     |
| APP-PAGES-DATA-097                   | An address carrying a malformed page, a page over the bound or a page past the last record draws the list's first page, never an error                                                    | ✅     |
| APP-PAGES-DATA-098                   | The pages of a list count only the records its reader may read: a page past hers draws her first page, exactly as a page past every record does                                           | ✅     |
| APP-PAGES-DATA-099                   | Changing a filter bar's conditions returns the list on its channel to its first page and drops that page from the address, while a list on no channel keeps its page                      | ✅     |
| APP-PAGES-DATA-100                   | Moving a list drawn from `children` to its next page costs one request and no document load, and as many statements as drawing its first page                                             | ✅     |
| APP-PAGES-DATA-PAGINATION-REGRESSION | User can complete full pagination workflow                                                                                                                                                | ✅     |

`pageSize` cannot exceed 100, the most rows the records API serves in one
request: a larger value is refused at validation, naming the ceiling
(`APP-PAGES-DATATABLE-PAGESIZE-003`, in
`US-PAGES-DATA-COMPONENTS-DATA-TABLE-PAGE-SIZE`). A reader who needs every row of a
larger table on one screen gets them a page at a time with `style: loadMore`;
a table grid declares that style on its own `pagination` block
(`US-PAGES-DATA-COMPONENTS-DATA-TABLE-LOAD-MORE`).

### Further pages of a list drawn from its own rows (`-089` to `-100`)

A list whose rows the server draws from `children` reaches its further pages
through the page's address: each list has its own parameter, `<id>.page` (the
list's `id`, or an id the engine derives from its place when the list declares
none or shares it), and the first page's address carries none. Page numbers
and Load more are links, so they work without scripts; once scripts run,
pressing one redraws that list alone, with no document load. A numbered list
shows the page named; a Load more or infinite list shows every page up to it,
so a reload or a shared link shows what the reader had. A page number that is
malformed, over 10,000 or past the reader's last record draws the first page.
The pages count only the records the reader may read, after the list's own
filter and its channel's conditions. Changing a filter bar's conditions sends
every list on its channel back to its first page; a page is never remembered.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataSourceSchema`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-004: Single Record Detail View

**As a** developer,
**I want to** bind a page to a single record using route parameters,
**so that** I can create detail pages for individual records.

### Configuration

```yaml
pages:
  - name: blog-post
    path: /blog/:slug
    meta:
      lang: en-US
      title: Blog Post
      description: Blog post detail
    components:
      - type: container
        dataSource:
          table: posts
          mode: single
          param: slug
        children:
          - type: text
            element: h1
            content: $record.title
          - type: text
            content: $record.content
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                          | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-015                 | `mode: "single"` fetches a single record                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-016                 | `param: "slug"` matches record by route parameter                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-017                 | Non-existent record returns 404                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-018                 | `$record.*` variables resolve to single record field values                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-026                 | A `$record` value that opens with a tag is escaped, never promoted to raw HTML                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATA-027                 | A record value interpolated into an author HTML ATTRIBUTE cannot mint a second attribute                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-028                 | A payload stored by an anonymous form submission renders as text in a PREFIXED template                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATA-SINGLE-REGRESSION   | User can complete full single record workflow                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATA-048                 | A page whose own single-record binding names no `param`, on a path with no segment, draws the first record the visitor may read, past a row the row-level rule hides from her, instead of answering 404                                                                                            | ✅     |
| APP-PAGES-DATA-049                 | The same page answers 404 to a visitor who may read no record of the table, and prints nothing of the rows she may not read                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-SINGLE-REGRESSION-2 | A coach opens the growth page with no route parameter and meets the first person she coaches                                                                                                                                                                                                       | [ ]    |
| APP-PAGES-DATA-054                 | A component bound to one record with a `filter` draws the record its filter matches (the budget of the page's own project, with `$param.*` resolved in the filter) and not the first record of the table                                                                                           | ✅     |
| APP-PAGES-DATA-055                 | A page bound to one record by its own `dataSource` with a `filter` and no `param` draws the first record its filter matches                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-056                 | A page bound to one record by a `param` and a `filter` answers 404 for a record its filter leaves out, exactly as for a record that does not exist, and names nothing of it                                                                                                                        | ✅     |
| APP-PAGES-DATA-SINGLE-REGRESSION-3 | A project page shows its own budget, and a release desk shows only the published notes it filters for                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-062                 | An `avatar` placed directly on a page bound to one record reads that record: its `label` is the accessible name, the initials derive from it while the photo is empty, and no `$record` token reaches the served page                                                                              | ✅     |
| APP-PAGES-DATA-063                 | A page bound to one record by a route parameter that names no column of the table, such as `/shelves/:shelf`, reads the record whose id the segment carries, answers 404 for one that does not exist, and a segment named after a column, such as `slug`, still matches that column                | ✅     |
| APP-PAGES-DATA-064                 | A `crud` `update` button placed directly on a page bound to one record writes its `data` to that record and shows its success toast, leaving every other record untouched                                                                                                                          | ✅     |
| APP-PAGES-DATA-080                 | A `crud` update button inside a container whose `dataSource` reads one record writes its `data` to that record when pressed, never to another record of the table                                                                                                                                  | ✅     |
| APP-PAGES-DATA-065                 | A form created from a page whose route parameter names no column, such as `/shelves/:shelf`, is accepted under the record the page shows; posted from a shelf that does not exist, or from a segment no id could hold, it is refused as a missing parent record, never with a server error         | ✅     |
| APP-PAGES-DATA-066                 | A page bound to one record by a date column, such as `/events/:day`, reads the record of a real date, and answers 404 for a segment that is no calendar date (`2026-02-30`, `garbage`) exactly as for a date no record holds, never with a server error                                            | ✅     |
| APP-PAGES-DATA-067                 | A page or a component bound to one record by a column the reader cannot read answers not found for every value of that column, exactly as for a value no record holds, while a reader of that column reads the record it names                                                                     | ✅     |
| APP-PAGES-DATA-UPDATE-NAVIGATE-001 | A `crud` `update` button on a page bound to one record follows its `onSuccess.navigate` once the write succeeds: to the same page, which then shows the new value, or to another page                                                                                                              | ✅     |
| APP-PAGES-DATA-069                 | A visitor who has not signed in, on a page of an app declaring `auth` whose container binds one record with `mode: single`, gets the record and nothing the config did not declare: no favourite star, no favourites script, and no request to the favourites or the recent items                  | ✅     |
| APP-PAGES-DATA-070                 | A reader who has signed in, on the same page, gets the favourite star beside the record, not yet pressed, and its script asks her favourites once and records the record in her recent items once                                                                                                  | ✅     |
| APP-PAGES-DATA-071                 | In an app that declares no `auth`, neither a component bound with `mode: single` nor a page bound to one record by its own `dataSource` draws favourites chrome, and opening either sends no request to the favourites or the recent items                                                         | ✅     |
| APP-PAGES-DATA-085                 | A reader who has signed in, on a page whose list reads one record in `mode: single` by a row or an item template, gets one favourite star for that record, drawn after the list and never among its items, and its script asks her favourites once and records the record in her recent items once | ✅     |
| APP-PAGES-DATA-086                 | An edit form in the row template of a list, bound to its row by `mode: single` and a filter on `$record.id`, shows that row's own values in every row of the list                                                                                                                                  | ✅     |
| APP-PAGES-DATA-087                 | Saving the edit form of one row of a list writes that row only, sends no write for any other row, and the page shows the new value after a reload                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-088                 | The edit form in a list row the reader may read but not change never changes it: the row stays as written, and any save is refused as not found, as the records API refuses it                                                                                                                     | ✅     |

### An edit form in a list row edits that row (APP-PAGES-DATA-086 to -088)

A list's row template can hold an edit form bound to the row it sits in: `mode: single` with a filter on `id` equal to `$record.id`. Such a form reads its record like a single-record form anywhere else, as the reader may see it, so each row's form holds that row's values and its save writes that row. A row the reader may read but not change is never changed through its form: the save is judged by the same rules as the records API. The binding is the one a record page already uses, with `$record.id` in place of a route parameter.

### A single-record binding draws only what the config declares (APP-PAGES-DATA-069 to -071)

A `mode: single` binding draws a favourite star only where it can work: in an app that declares `auth`, for a reader who has signed in. A visitor, and every reader of an app without `auth`, gets the declared children alone and sends no such request.

### An update button moves on once its write succeeds (APP-PAGES-DATA-UPDATE-NAVIGATE-001)

A `navigate` in `onSuccess` is followed once an update button on a record page has written its row (`APP-PAGES-DATA-064`), like every other action's — to another page, or to the page's own address, which loads the page again and reads the record's new value.

### A Bound `$record` Value Is Never Markup (APP-PAGES-DATA-026)

A `$record.*` value is data. The author's template decides, before any record is
read, whether a string is markup or text, and the value is written into it as
text: `content: '$record.bio'` prints the biography whatever characters it holds,
in every component that takes `content`. The rule is held where the value is
printed, so it covers a value written through the records API and one posted by a
public form alike. The whole contract, with its JSON-LD and address halves, is
[stored-xss-record-content.md](../../security/stored-xss-record-content.md).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataSourceSchema`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-005: Search Mode

**As a** developer,
**I want to** enable search on a data source,
**so that** users can find records by typing search queries.

### Configuration

```yaml
components:
  - type: list
    dataSource:
      table: posts
      mode: search
      searchFields:
        - title
        - content
      limit: 5
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                         | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-019                          | `mode: "search"` enables search                                                                                                                   | ✅     |
| APP-PAGES-DATA-020                          | `searchFields` defines which fields are searched                                                                                                  | ✅     |
| APP-PAGES-DATA-021                          | A search list applies what the reader types 250 ms after the last keystroke                                                                       | ✅     |
| APP-PAGES-DATA-022                          | `limit` caps search results                                                                                                                       | ✅     |
| APP-PAGES-DATA-SEARCH-REGRESSION            | User can complete full search workflow                                                                                                            | ✅     |
| APP-PAGES-DATA-039                          | A search list hands its island only the rows the row-level rule shows the visitor                                                                 | ✅     |
| APP-PAGES-DATA-SEARCH-PERMISSION-REGRESSION | A search list carries only the rows each visitor may read                                                                                         | [ ]    |
| APP-PAGES-DATA-051                          | A search list with a `filter`, a `sort`, a `limit` and an item template draws its search box and its rows at the top level of a page              | ✅     |
| APP-PAGES-DATA-052                          | The same search list placed inside a container draws its search box and its rows                                                                  | ✅     |
| APP-PAGES-DATA-053                          | The same search list two layout levels down, in a flex inside a container, draws its search box and its rows                                      | ✅     |
| APP-PAGES-DATA-SEARCH-REGRESSION-2          | A search list works one and two layout levels down                                                                                                | ✅     |
| APP-PAGES-DATA-102                          | A metadata entry on a select field prints the option label in the page language in a search list, as in any other list, before and after a search | ✅     |

### A search list wherever it is placed (`-051` .. `-053`)

A search list draws its search box and its rows wherever it is placed, at the top level of a page or inside layout containers, as a table, a browser-fetched list and a single-record form do.

### A select in a search list's metadata (`-102`)

A search list draws its rows from the same template, so it reads a value the same way: the label in the page language, and the value of an option that declares none.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataSourceSchema`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-006: Permission-Based Display

**As a** developer,
**I want to** data binding to respect table and field-level permissions,
**so that** unauthorized users cannot see restricted data.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: admin
    - name: member
tables:
  - name: posts
    fields:
      - name: title
        type: single-line-text
      - name: internal_notes
        type: single-line-text
    permissions:
      read:
        - admin
        - member
      fields:
        - field: internal_notes
          read:
            - admin
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-023                              | Data binding respects table-level read permissions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-024                              | Unauthorized table access returns 404 (not 403)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-025                              | Field-level permissions filter out restricted fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATA-PERMISSION-REGRESSION            | User can complete full permission display workflow                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-029                              | A page bound to one record never prints a field the visitor may not read, and prints it for an admin                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DATA-030                              | A page bound to a record the row-level rule hides from the visitor answers 404                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-031                              | A page bound to a record of a table the visitor may not read answers 404                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-032                              | A collection page never prints a field the visitor may not read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-RECORD-PERMISSION-REGRESSION     | Pages bound to one record print only what each visitor may read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | [ ]    |
| APP-PAGES-DATA-037                              | A list prints only the rows the row-level rule shows the visitor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATA-038                              | A list never prints a field the visitor may not read, however deep in its row template                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DATA-LIST-PERMISSION-REGRESSION       | A list prints only the rows and fields each visitor may read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-DATA-040                              | A page bound to one record by its page-level single binding answers a trashed record 404, as the records API does, and prints nothing of it                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATA-041                              | A component bound to one record in single mode draws nothing of a trashed record                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATA-042                              | A list prints no trashed record                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-TRASH-REGRESSION                 | A manager never sees a former report in the trash on any page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | [ ]    |
| APP-PAGES-DATA-043                              | In an app with auth, a list over a table with no permissions block prints a signed-out visitor none of its rows, as the records API refuses her                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-044                              | In an app with auth, a search list over a table with no permissions block hands a signed-out visitor none of its rows, as the records API refuses her                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-UNDECLARED-TABLE-REGRESSION      | A signed-out visitor reads on a page no row of a table the records API refuses her                                                                                                                                                                                                                                                                                                                                                                                                                                                              | [ ]    |
| APP-PAGES-DATA-045                              | A single-record binding with no route parameter draws the first record the visitor may read, past a first row the row-level rule hides from her                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-FIRST-READABLE-REGRESSION        | A manager opens the record page with no route parameter and meets her own report                                                                                                                                                                                                                                                                                                                                                                                                                                                                | [ ]    |
| APP-PAGES-DATA-046                              | A collection page addressed to a row the read rule hides from its visitor answers exactly as one addressed to a missing row: the same 404 and the same page, so the status tells her nothing                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-HIDDEN-ROW-COLLECTION-REGRESSION | A member cannot tell a sealed court file from a missing one by its page                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | [ ]    |
| APP-PAGES-DATA-047                              | A page bound to a record of a table with no row-level rule, readable only through a role an assignment gives, answers exactly as one addressed to a missing record, as the records API does, and prints nothing of it                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-ASSIGNMENT-SCOPE-REGRESSION      | An assigned engineer reads on a page only what the records API lets her read                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-DATA-103                              | A grid, a filter bar, a gallery and what a drawer holds name to their reader only the fields she may read, on the page and in the reads it plans: a total, a filter (a bar's or a select's), a card part or a linked record's name on another field is left out, and the grid keeps its rows and its other totals. A grid filtered by such a field is left out, one sorted by it keeps its rows, a tab counting by it keeps its label, and an action that writes one she may neither read nor write is not drawn. An admin is served every part | ✅     |
| APP-PAGES-DATA-104                              | A record page leaves out for its reader the line of a field she may not read, a part shown under a condition on one, and the button that writes one she may neither read nor write; it keeps the button that writes one she may write. An admin is served them all                                                                                                                                                                                                                                                                              | ✅     |

### An assignment role opens on a page only what it opens on the records API (`APP-PAGES-DATA-047`)

A `user_access` assignment gives its holder a role, which the records API counts only on a table
that declares row-level rules.

The rule: a page counts an assignment's role exactly where the records API does — on a table with
row-level rules, where the rule then picks the rows — so the page of a record readable only through
such a role answers as a missing one.

### A trashed record is drawn on no page

The records API answers a trashed record as one that does not exist. A page that draws records on
the server answers the same: a page bound to one record by its page-level single binding answers a
trashed record 404 (`APP-PAGES-DATA-040`), a component bound in single mode draws nothing of it
(`-041`), and a list leaves it out (`-042`), as a `collection` page already does.

### A table's read rule on a page of an app with no `auth` block

A page of an app that declares no `auth` block draws a visitor exactly the rows the records API
lists her: a table's `rowLevelPermissions.read` rule and its field read grants apply there as they
do to any reader with no session, on every list, nested list, record page, collection page, KPI and
feed. The criteria live with the other no-auth rules, in
`docs/user-stories/as-developer/tables/permissions/public-anonymous-read.md`
(`APP-TABLES-PUBLIC-READ-019` … `-027`); the decision is DEC-1317.

### A table with no permissions block, in an app with auth

In an app with auth, the records API refuses a signed-out visitor a table that declares no
permissions. A page follows the same answer: a list or a search list over such a table gives a
signed-out visitor none of its rows (`APP-PAGES-DATA-043`, `-044`). A table meant to be public
declares `read: 'all'`.

### A single record with no route parameter

A `mode: single` binding with no `param`, on a path with no matching segment, draws the first record
the visitor may read: a first row the row-level rule hides from her is passed over rather than
answering the page 404 (`APP-PAGES-DATA-045`).

The same holds for a page bound to one record by its OWN `dataSource` (`APP-PAGES-DATA-048`):
`dataSource: { table, mode: single }` with no `param` on `/system/growth` binds the first record the
visitor may read. A visitor who may read no record still gets 404 (`APP-PAGES-DATA-049`).

### A single record honours its filter

A `mode: single` binding with a `filter` draws the first record its filter matches; with a `param`
too, the record the route names AND the filter admits (`APP-PAGES-DATA-054` to `-056`). A record the
filter leaves out answers as one that does not exist: the page's 404, as for a `param` naming no
row. `$param.*` and `$currentUser.*` tokens in that filter resolve exactly as in list mode. The form
side is `APP-PAGES-CRUD-073`; a hidden link filled from such a page is held to the same filter at
submission (`APP-FORMS-INLINE-CREATE-021`). Decision: DEC-461.

### A page bound to one record answers the same gates as the records API

A component bound to data already drops any child naming a field the visitor may not read (`APP-PAGES-DATA-025`). A page bound to one record through its own `dataSource: { table, mode: single, param }`, and a `collection` page resolving its record from the URL, substitute that record's `$record.*` tokens into the whole page, so the record is judged for the visitor before any token is read.

A page's own record follows the three gates the records API applies to the same visitor:

1. **Table read** — a visitor the table's `read` permission refuses gets a 404, the answer for a record that does not exist;
2. **Row-level read** — a record the table's `rowLevelPermissions.read` hides from the visitor answers 404 as well, so a page cannot be used to learn which ids exist;
3. **Field-level read** — a field the visitor may not read resolves to nothing: its value never reaches the HTML, and neither does the raw `$record.<field>` token.

The row-level answer is 404 rather than the access-denied page a `collection` page shows an authenticated operator (`APP-PAGES-COLLECTION-022`): a page bound by `dataSource` has no assignment to explain, and 404 is the answer the same page already gives for an id that does not exist (`APP-PAGES-DATA-017`). A `collection` page keeps its own row-level answer and takes the field-level rule only.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `DataSourceSchema`
- **Page-level record**: `src/presentation/render/resolve/page-parent-resolver.ts` → `resolvePageParentRecord`, substituted by `src/presentation/render/resolve/page-system-record-binding.ts` → `applyPageLevelRecordBinding`
- **Collection record**: `src/presentation/render/resolve/page-collection-resolver.ts` → `resolveCollectionPage`
- **Read plan**: `src/domain/models/app/tables/read-access-plan-service.ts` → `buildReadAccessPlan`, `stripRestrictedColumns`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-SOURCE: System read-endpoint data source

**As a** developer,
**I want to** bind a `list` (and the rows-oriented data-bound family) to a named read endpoint instead of a declared database table,
**so that** I can render an operational, read-only directory — a run history, an audit log, a metrics list — over an existing system endpoint without first modelling it as a `tables` entry.

### Overview

This generalizes the `table` `dataSource.system` rows binding (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`) to the whole list family. Because the `list` component composes the shared `dataBoundFields` (which carries the discriminated `DataSource ∪ { system: SystemSourceSchema }` union), a `list` can render its items from a named read endpoint — any `/api/admin/*` or system read route — instead of a declared table.

When `dataSource.system` is present:

1. The list **fetches `system.endpoint`** (merging `system.query` static params with its own read params) instead of `/api/tables/:t/records`.
2. The `{ [rowsKey]: [...rows] }` response envelope is **normalized** to the list's items (total = `[totalKey]` when present, otherwise the rows length). The config `listDisplay.itemTemplate` renders against those rows.
3. The `app.tables` field cross-validation is **skipped** — the `itemTemplate` `$record.*` references describe the endpoint envelope shape, not a declared table.
4. Database-table-only writes are **gated OFF**: there is no create/edit/delete affordance. Read-side search (`mode: search`) and pagination (`loadMore`) stay ON.
5. The normal `{ table, ... }` DB-table binding is **completely unchanged**.

This is a reusable platform capability: any Sovrium app config can bind a `list` to a system read endpoint.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: runs-list
    path: /runs-list
    components:
      - type: list
        props:
          id: runs-list
        # System read-endpoint binding — mutually exclusive with `table`.
        dataSource:
          system:
            endpoint: /api/admin/automations/runs # required — the read endpoint
            rowsKey: items # array key in the response envelope (default 'items')
            idKey: id # row id key (default 'id')
        # The item template renders fields from the ENDPOINT envelope — NOT
        # app.tables fields, because cross-validation is skipped here.
        listDisplay:
          itemTemplate:
            title: '$record.automationName'
            subtitle: '$record.status'
          emptyMessage: Aucune exécution
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                         | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-LIST-SYSTEM-001        | A system-source list whose `itemTemplate` fields are NOT app.tables fields boots successfully (field cross-validation is skipped)                 | ✅     |
| APP-PAGES-LIST-SYSTEM-002        | With `dataSource.system`, the list fetches `system.endpoint` and never falls through to `/api/tables/:t/records`                                  | ✅     |
| APP-PAGES-LIST-SYSTEM-003        | The `{ items: [...] }` envelope is normalized to list items; `total` falls back to rows length when `totalKey` is absent                          | ✅     |
| APP-PAGES-LIST-SYSTEM-004        | The `listDisplay.itemTemplate` renders against endpoint rows (config drives rendering, not a table schema)                                        | ✅     |
| APP-PAGES-LIST-SYSTEM-005        | `dataSource.system.query` static params are merged into the endpoint request                                                                      | ✅     |
| APP-PAGES-LIST-SYSTEM-006        | A system-source list offers no record-write affordances (no create/edit/delete)                                                                   | ✅     |
| APP-PAGES-LIST-SYSTEM-007        | A system-source list names no view: `view` beside `system` is refused when the config loads                                                       | ✅     |
| APP-PAGES-LIST-SYSTEM-008        | Read-side controls (search / load-more) stay ON for a system source: they re-read the endpoint, never the records API                             | ✅     |
| APP-PAGES-LIST-SYSTEM-009        | The existing `dataSource.table` binding still renders table rows as list items unchanged (discriminated-union regression)                         | ✅     |
| APP-PAGES-LIST-SYSTEM-REGRESSION | A system-source list validates, fetches its endpoint, normalizes the envelope into items, gates writes off, keeps read controls, leaves DB intact | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                          | Spec file                                                                           |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| APP-PAGES-LIST-SYSTEM-001 .. -009 + -SYSTEM-REGRESSION | `specs/pages/data-components/data-binding/system-read-endpoint-data-source.spec.ts` |

### Implementation References

- **Shared schema (lift point)**: `src/domain/models/app/pages/components/component-types/modules/data-bound.ts` → `dataBoundFields.dataSource` (the discriminated `DataSource ∪ { system: SystemSourceSchema }` union inherited by `list`)
- **System source shape**: `src/domain/models/app/pages/components/system-source.ts` → `SystemSourceSchema`
- **Component composition**: `src/domain/models/app/pages/components/component-types/data/list/index.ts` → `listFields` (spreads `dataBoundFields`)
- **Same binding on a table**: `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE` — `docs/user-stories/as-developer/pages/data-components/data-table.md`
- **Island fetch + normalization**: the list island branches on `dataSource.system`: it fetches `system.endpoint` (+ `system.query`), normalizes `{ [rowsKey]: [...] }` → items, renders `listDisplay.itemTemplate`, and offers no write

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL: System single-record detail binding

**As a** developer,
**I want to** bind a page (page-level `dataSource`, `mode: single`) to a SINGLE record fetched from a system DETAIL endpoint instead of a declared table's `/records/:id`,
**so that** I can build a record-detail page over an operational system record — an automation run, a form submission, a connected account — exposing it as the page's `$record`/`$parent` context for descendant components, without first modelling it as a `tables` entry.

### Overview

This widens the **page-level** `dataSource` (`US-PAGES-DATA-COMPONENTS-DATA-BINDING-004`'s single-record binding) from the DB-only `DataSourceSchema` to a discriminated union `DataSourceSchema ∪ { system: SystemDetailSourceSchema }`. When the page-level `dataSource.system` is present:

1. The page **fetches `system.endpoint`** with the route parameter (`param`, default `id`) substituted into the endpoint's `:param` placeholder — e.g. `/api/admin/automations/runs/:runId` — instead of `/api/tables/:t/records/:id`.
2. The response is **normalized** to the single record at `recordKey` (or the whole body when absent); its id is read from `idKey`. The resolved record is exposed as the page's `$record`/`$parent` context, so descendant components (`text`, `record-field`, embedded forms with `inlinePrefill`) resolve `$record.*` / `$parent.*` from it.
3. The `app.tables` field cross-validation is **skipped** — the `$record.*` references describe the endpoint envelope shape, not a declared table.
4. The normal `{ table, mode: single, param }` page-level binding (`APP-PAGES-DATA-015 .. -018`) is **completely unchanged**.

`SystemDetailSourceSchema` is the single-record counterpart to the rows-envelope `SystemSourceSchema` (the `-SYSTEM-SOURCE` block above): rows extract an array (`rowsKey` + `totalKey`) for LIST components, while this detail envelope injects an id (`param`) and extracts ONE record (`recordKey`). This is the same reusable platform capability that backs the system-detail record drawer — a `drawer` with `dataSource.system` (`US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER`) and the self-binding `record-field` (`US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007`).

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: run-detail
    path: /runs/:id
    meta:
      lang: en-US
      title: Run
      description: Automation run detail
    # Page-level single-record binding to a SYSTEM detail endpoint — mutually
    # exclusive with `table`. The route `:id` is injected into the endpoint slot.
    dataSource:
      system:
        endpoint: /api/admin/automations/runs/:runId # required; :runId is the id slot
        param: runId # route param injected into :runId (default 'id')
        # recordKey omitted: the runs detail endpoint returns the record at the top
        # level. Set recordKey for endpoints that nest it under a key.
    components:
      # $record.* now resolves against the ENDPOINT record, not an app.tables row.
      - type: text
        props:
          id: run-status
        content: '$record.status'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                   | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-SINGLE-SYSTEM-001        | A page with page-level `dataSource: { system }` resolves a single record from the detail endpoint and exposes `$record.*` to descendants    | ✅     |
| APP-PAGES-DATA-SINGLE-SYSTEM-002        | With page-level `dataSource.system`, the page fetches `system.endpoint` and never falls through to `/api/tables/:t/records/:id`             | ✅     |
| APP-PAGES-DATA-SINGLE-SYSTEM-003        | The route `param` value is injected into the endpoint's `:param` placeholder; `$record.*` resolves multiple fields from the resolved record | ✅     |
| APP-PAGES-DATA-SINGLE-SYSTEM-004        | The existing `{ table, mode: single, param }` page-level binding still resolves a DB record unchanged (discriminated-union regression)      | ✅     |
| APP-PAGES-DATA-SINGLE-SYSTEM-REGRESSION | A system-detail page binding fetches its endpoint with the route id injected, exposes `$record.*`, and leaves the DB single binding intact  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                        | Spec file                                                                              |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| APP-PAGES-DATA-SINGLE-SYSTEM-001 .. -004 + -SINGLE-SYSTEM-REGRESSION | `specs/pages/data-components/data-binding/system-single-record-detail-binding.spec.ts` |

### Implementation References

- **Lift point**: `src/domain/models/app/pages/page.ts` → `PageSchema.dataSource` (the `DataSource ∪ { system: SystemDetailSourceSchema }` union)
- **System detail source shape**: `src/domain/models/app/pages/components/system-detail-source.ts` → `SystemDetailSourceSchema`
- **Detail endpoint**: `GET /api/admin/automations/runs/:runId` — `src/presentation/api/admin/automations-routes.ts`
- **DB single binding**: `US-PAGES-DATA-COMPONENTS-DATA-BINDING-004` — the `{ table, mode: single, param }` binding this generalizes
- **Sibling capabilities**: `US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER` (system-detail drawer) and `US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007` (record-field self-binding)
- **Page resolver**: the page data-source resolver branches on `dataSource.system`: it fetches `system.endpoint` (route id injected into `:param`), normalizes `{ [recordKey]: {...} }` → record, and exposes it as `$record`/`$parent`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-007: System source catalog

**As a** developer,
**I want to** declare a reusable system read-endpoint **once** in an `app.systemSources` catalog and bind data components to it **by name** (`dataSource: { systemSource: <name> }`),
**so that** my config is decoupled from raw REST paths, a source's endpoint/envelope config lives in one place, and `sovrium validate` can verify **offline** that every reference points at a declared source.

### Overview

A data component can bind to a system read endpoint inline, repeating the raw path (and its `rowsKey`/`idKey`/`totalKey`/`query` envelope config) at every use site:

```yaml
dataSource: { system: { endpoint: /api/admin/automations/runs, rowsKey: items } }
```

The **named system-source catalog** lets a config author declare that source ONCE, addressable by name, and reference it everywhere by a short name:

```yaml
systemSources:
  - name: runs
    endpoint: /api/admin/automations/runs
    rowsKey: items
# …elsewhere…
dataSource: { systemSource: runs } # resolves to the 'runs' catalog entry
```

Contract:

1. **Catalog** — `app.systemSources` is an optional, app-level array of `{ name, endpoint, rowsKey?, idKey?, totalKey?, query? }` entries (the rows-envelope shape, identical to the inline `{ system }` form plus a `name`). When present it must declare **at least one** source, and every `name` must be **unique** (a duplicate makes a reference ambiguous).
2. **Shorthand** — a data component's `dataSource` accepts `{ systemSource: <name> }` as a third discriminated alternative alongside `{ table, ... }` and inline `{ system: { endpoint, ... } }`. It resolves to the catalog entry of that name and then behaves **exactly** like the inline `{ system }` form (same fetch, same envelope normalization, same read-only gating).
3. **Offline validation** — every `{ systemSource: <name> }` reference is cross-validated against the catalog at decode time. An **unknown** name **fails validation**, so `sovrium validate` rejects a dangling reference without booting the app (the config-as-code validation win).
4. **Coexistence** — the inline `{ system: { endpoint } }` form is **completely unchanged** and works alongside the catalog; an app may use either or both.

Any Sovrium app config can declare a catalog and bind by name. The operator console uses one for the dashboard's automations Exécutions directory (`US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS`) and its global search (`US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH`).

### Configuration

```yaml
# Declare the sources once, at the app level.
systemSources:
  - name: runs
    endpoint: /api/admin/automations/runs
    rowsKey: items # array key in the response envelope (default 'items')
    idKey: id # row id key (default 'id')
    totalKey: total # optional total-count key; falls back to rows length
  - name: failed-runs
    endpoint: /api/admin/automations/runs
    query: # STATIC params merged into every request
      status: failed

pages:
  - name: runs
    path: /runs
    components:
      # Bind by NAME instead of inlining the raw endpoint path.
      - type: table
        dataSource:
          systemSource: runs
        columns:
          - field: automationName
            label: Automatisation
          - field: status
            label: État
      - type: table
        dataSource:
          systemSource: failed-runs # reuse a second catalog entry
        columns:
          - field: automationName
            label: Automatisation
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                            | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATA-SYSTEM-CATALOG-001        | An app declaring an `app.systemSources` catalog (named sources, no references) validates and boots                                                                                   | ✅     |
| APP-PAGES-DATA-SYSTEM-CATALOG-002        | A `table` bound via `dataSource: { systemSource: 'runs' }` resolves to the catalog entry and fetches that entry's endpoint                                                           | ✅     |
| APP-PAGES-DATA-SYSTEM-CATALOG-003        | A `{ systemSource: <name> }` reference to a source NOT in the catalog fails validation (the boot is rejected before serving)                                                         | ✅     |
| APP-PAGES-DATA-SYSTEM-CATALOG-004        | The resolved source applies its envelope config (`rowsKey` / static `query`) to the bound grid exactly as the inline `{ system }` form would                                         | ✅     |
| APP-PAGES-DATA-SYSTEM-CATALOG-005        | A catalog declaring two entries with the same `name` fails validation (duplicate-name reject: references must be unambiguous)                                                        | ✅     |
| APP-PAGES-DATA-SYSTEM-CATALOG-006        | The inline `dataSource: { system: { endpoint } }` form keeps working unchanged alongside a declared catalog (both forms coexist)                                                     | ✅     |
| APP-PAGES-DATA-SYSTEM-CATALOG-REGRESSION | A named-catalog workflow validates, resolves a reference to fetch its endpoint, applies the entry's envelope config, rejects an unknown reference, and leaves the inline form intact | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                          | Spec file                                                                |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| APP-PAGES-DATA-SYSTEM-CATALOG-001 .. -006 + -SYSTEM-CATALOG-REGRESSION | `specs/pages/data-components/data-binding/system-source-catalog.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/system-sources/index.ts` → `SystemSourceCatalogSchema` (`app.systemSources`), `SystemSourceSchema` (one entry), `SystemSourceRefSchema` (the `{ systemSource }` shorthand).
- **App wiring**: `src/domain/models/app/index.ts` → `systemSources: Schema.optional(SystemSourceCatalogSchema)` field + the folded reference cross-validation in the final bundled `Schema.filter`
- **Reference cross-validation**: `src/domain/models/app/pages/system-source-validation.ts` → `validateAllSystemSourceReferences` (walks the page/component tree, rejects an unknown reference)
- **Shorthand union members**: `src/domain/models/app/pages/components/component-types/data/table/index.ts` (`dataTableFields.dataSource`) + `…/data-table/schema.ts` (`DataTableDataSourceSchema`) — both add `SystemSourceRefSchema` as a third discriminated alternative
- **Runtime resolution**: the table island resolves `{ systemSource: <name> }` against `app.systemSources` to the entry's `{ endpoint, rowsKey, idKey, totalKey, query }`, then fetches and normalizes identically to the inline `{ system }` path
- **Reusable inline binding it builds on**: `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE` (`docs/user-stories/as-developer/pages/data-components/data-table.md`)

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-008: Cross-component shared filter / period binding

**As a** developer,
**I want to** bind one or more data components to a sibling selector / filter / period control so they **re-read** whenever that control's value changes — merging the control's published params into each component's request,
**so that** a page can share one filter (or one period window) across a KPI strip, a chart and a table **without** a bespoke client-side island wiring them together.

### Overview

A data source subscribes to a shared **filter / period** state: a selector whose value is a **request-param bag** (e.g. `{ automationName, status }` for a runs filter bar, or `{ from, to, granularity }` for a period selector) that fans out to **one-or-more** sibling components, each merging that value into its own request.

The binding is `bindTo` with one optional companion field, `sharedFilter`:

1. **Subscriber reference (`bindTo`)** — a string naming the channel the data source listens to. With `sharedFilter` set, every control publishing on that channel narrows each request the source makes.
2. **Param mapping (`sharedFilter`)** — the companion that marks the bound publisher as a shared-filter source whose published params are merged into **every** request this data source issues (its DB `table` OR its `system.endpoint`) — the **dynamic counterpart** to a system source's static `query`. `sharedFilter.params` (optional) selects which keys this subscriber consumes from the publisher's bag; omit to merge the full bag verbatim. It is **inert without `bindTo`** (mirroring how `pollIntervalMs` is ignored without `refreshMode: poll`).
3. **One-to-many fan-out** — one selector can drive many sibling subscribers; each subscriber chooses its own param subset, so a `{ from, to, granularity }` period bag can feed a chart (all three) and a top-pages table (`[from, to]` only) from a single control.

Both source forms carry the binding: the shared DB-table `DataSourceSchema` and the shared system rows-envelope `SystemSourceSchema`. The `chart` and `kpi` specialized system sources do not.

### Configuration

```yaml
pages:
  - name: runs
    path: /runs
    meta:
      lang: fr-FR
      title: Exécutions
      description: Run history
    components:
      # A shared filter publisher on the `runs-filter` channel.
      - type: search-input
        publishes: { bindTo: runs-filter, param: status }
      # A runs grid that merges the publisher's params into its system request.
      - type: table
        dataSource:
          system:
            endpoint: /api/admin/automations/runs
            rowsKey: items
            bindTo: runs-filter # the channel
            sharedFilter:
              params: [status] # merge the shared value under ?status=
        columns:
          - field: automationName
            label: Automatisation
          - field: status
            label: État
```

The binding is available wherever a `dataSource` is — in a reusable component template (`app.components`, incl. nested `children`), in a page-level `dataSource`, and in a page component — across the DB-table form and the system rows-envelope form alike:

```yaml
# Reusable component templates carry the shared-filter binding too.
components:
  - name: runs-grid
    type: table
    dataSource:
      table: runs
      bindTo: status-filter
      sharedFilter:
        params: [status] # components.dataSource.sharedFilter (DB form)
    columns:
      - field: status
        label: État
  - name: runs-system-grid
    type: table
    dataSource:
      system:
        endpoint: /api/admin/automations/runs
        rowsKey: items
        bindTo: status-filter
        sharedFilter:
          params: [status] # components.dataSource.system.sharedFilter
    columns:
      - field: status
        label: État
  - name: runs-panel
    type: container
    children:
      - type: table
        dataSource:
          table: runs
          bindTo: status-filter
          sharedFilter:
            params: [status] # components.children.dataSource.sharedFilter
        columns:
          - field: status
            label: État
      - type: table
        dataSource:
          system:
            endpoint: /api/admin/automations/runs
            bindTo: status-filter
            sharedFilter:
              params: [status] # components.children.dataSource.system.sharedFilter
        columns:
          - field: status
            label: État
pages:
  - name: audience
    path: /audience
    meta:
      lang: en-US
      title: Audience
      description: Period-bound audience
    dataSource:
      table: events
      bindTo: period
      sharedFilter:
        params: [from, to] # pages.dataSource.sharedFilter (page-level source)
    components:
      - type: table
        dataSource:
          table: events
          bindTo: period
          sharedFilter:
            params: [from, to] # pages.components.dataSource.sharedFilter
        columns:
          - field: name
            label: Name
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                               | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-SHARED-FILTER-001          | A DB-table `dataSource` carrying `bindTo` + `sharedFilter` (the shared filter/period subscriber binding) validates and boots                                                                                                                                            | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-002          | A system `dataSource` (`{ system: { endpoint, bindTo, sharedFilter } }`) validates and boots. The shared filter is the dynamic counterpart to the static `query`                                                                                                        | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-003          | When the bound publisher's value changes, the subscriber re-reads and merges the shared value into its request as the named param (`sharedFilter.params: [status]` → `?status=`)                                                                                        | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-004          | One publisher drives MANY sibling subscribers: both a DB-table and a system-source component bound to the same selector re-read when its value changes                                                                                                                  | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-005          | `sharedFilter.params` selects a SUBSET of the shared bag: a subscriber naming `[from, to]` merges the two keys two controls publish; a subscriber with no `params` merges the full bag verbatim                                                                         | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-006          | A search box publishing `q` narrows a subscribed grid through the records API full-text query, and contributes no other param                                                                                                                                           | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-REGRESSION   | A shared-filter workflow: a publisher drives a DB-table + a system subscriber, each merging its param subset, while a legacy `search-input` binding on the page keeps driving its search                                                                                | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-007          | A select publishing a condition (`publishes: { bindTo, field, operator }`) narrows a table-bound grid on its channel to the records the condition keeps                                                                                                                 | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-008          | Two conditions on one channel narrow together, and clearing one control withdraws only its own condition                                                                                                                                                                | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-009          | A condition publisher and a filter bar on one channel combine with AND, and the bar keeps its chip                                                                                                                                                                      | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-010          | A grid with `publishes` publishes the row a reader clicks; a second grid on the channel narrows to that record's tasks, and clicking the row again clears the selection                                                                                                 | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-011          | A grid with `selection.mode: multiple` publishes every selected id, which an `in` condition reads as any of them                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-012          | A list with `publishes` publishes the item a reader clicks                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-013          | A board with `publishes` publishes the card a reader clicks                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-014          | A gallery with `publishes` publishes the card a reader clicks                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-015          | A calendar with `publishes` publishes the event a reader clicks                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-016          | A map with `publishes` publishes the pin a reader selects                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-017          | A publisher with `url: true` writes its contribution into the address as `?<channel>.<key>=` without navigating, and a reload opens with the same control value and narrowing                                                                                           | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-018          | Without `url`, a publisher leaves the address untouched and a reload opens unnarrowed: the narrowing is stored nowhere                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-019          | `sovrium validate` warns, and still validates, about a channel a data component listens to that no control publishes on and about one a control publishes on that nothing listens to                                                                                    | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-020          | A publishing control carries `aria-controls` naming the id of every data component on its channel, derived by the engine                                                                                                                                                | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-021          | A data component narrowed through its channel announces its new result count in a polite live region                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-022          | `dataSource.targetId` and the `filter` page action are refused at load, each naming its path and `publishes` as the replacement                                                                                                                                         | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-REGRESSION-2 | A sales lead narrows the pipeline from controls on the page, keeps the narrowing in the address, and drills from each kind of list into the tasks of the project she picks                                                                                              | [ ]    |
| APP-PAGES-DATA-SHARED-FILTER-023          | A search box publishing `q` narrows a list drawn from its row template to the rows the records API full-text query returns, as the reader types, and clearing the box brings every row back                                                                             | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-024          | A page opened at an address carrying its channel search term (`?<channel>.q=`) draws its row-template list already narrowed, without any script, and the search box holds the term                                                                                      | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-025          | A search term and a condition published on one channel narrow a row-template list together, to the rows both keep, and a reload opens on the same rows                                                                                                                  | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-026          | A search term found only in a field the reader may not read keeps no row of a row-template list, so the list never tells her what that field holds                                                                                                                      | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-027          | A select publishing a condition narrows a row-template list on its channel when the reader picks a value, the address it writes (`?<channel>.<field>=`) opens the page already narrowed, and an address naming a field no control on the page publishes narrows nothing | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-028          | A toggle group publishing a condition narrows a row-template list on its channel when the reader presses an item, and releasing it brings every row back                                                                                                                | ✅     |
| APP-PAGES-DATA-SHARED-FILTER-029          | `sovrium validate` counts a listener whose `dataSource` is passed to a component as an input: a channel only it hears is not reported, and a misspelled one is reported from both sides                                                                                 | ✅     |

### A search box or a control narrows a list drawn from its row template (`-023` … `-028`)

A `list` with a `children` row template is drawn by the server, so the channel reaches it through the page address and a page render, never through a read in the browser.

The search box's term narrows it as it narrows a grid: to the rows the records API's `?q=` returns the same reader, AND-combined with the channel's conditions. A term only matches what the reader may read, so a word held in a field hidden from her keeps no row. A control publishing a condition, a select or a toggle group, narrows it the same way, when the reader picks a value and from the address the control writes, `?<channel>.<field>=`. The server reads that address through the controls the page declares on the channel, so only a field a control publishes can be narrowed from the address. The search box waits for the reader to pause before it publishes, so a page render follows a pause, not each keystroke.

### Composed data controls (`-007` … `-022`)

A data component draws no controls of its own: the controls sit on the page and reach the data through this channel. Three rules make that possible.

- **A condition, not only a param.** A table read through the records API narrows by one param, `filter`, a condition tree. `publishes: { bindTo, field, operator }` contributes one condition, AND-merged into the channel's `filter` with every other control's condition and with a filter bar's expression, one per control, never overwriting one; clearing the control withdraws it. The param form `{ bindTo, param }` stays for a subscriber that reads its own params.
- **Selections publish.** `table`, `list`, `kanban`, `gallery`, `event-calendar` and `map` take the `publishes` key `tree` and `graph` already carry. The value is the selected record's id; a multi-select grid publishes the ids comma-joined, which `in` reads as any of them.
- **The address, opt-in.** `publishes.url: true` mirrors the contribution as `?<channel>.<key>=` with `history.replaceState` and reads it back on load. Without it nothing is kept: no server row, no browser storage.

A channel with one side only is a load-time warning, not a refusal, because a section of the page that completes it may not be written yet. A publishing control names its subscribers in `aria-controls`, derived rather than authored, and a narrowed subscriber announces its count in a polite live region. `dataSource.targetId` and the `filter` page action are refused at load, naming `publishes`.

**A listener placed through a component input counts (`-029`).** A component template that takes its whole binding as a `kind: json` input (`dataSource: $rows`) listens on the channel its placement passes. `validate` reads the component as placed, inputs filled in, so the channel is known to have a listener, and a channel misspelled in the placement is a warning on both sides rather than on the control's alone.

- **Selection without a declared `selection`.** On a grid with no `selection`, a row click selects the row for publishing (`aria-selected="true"`), and clicking it again clears it; with `selection.mode: multiple` the checkboxes drive it.

### E2E spec ID → file mapping

| Spec ID range                                                          | Spec file                                                                                       |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| APP-PAGES-DATA-SHARED-FILTER-001 .. -006 + -SHARED-FILTER-REGRESSION   | `specs/pages/data-components/data-binding/cross-component-shared-filter-period-binding.spec.ts` |
| APP-PAGES-DATA-SHARED-FILTER-007 .. -022 + -SHARED-FILTER-REGRESSION-2 | `specs/pages/data-components/data-binding/cross-component-shared-filter-period-binding.spec.ts` |
| APP-PAGES-DATA-SHARED-FILTER-023 .. -029                               | `specs/pages/data-components/data-binding/cross-component-shared-filter-period-binding.spec.ts` |

### Implementation References

- **Schema (DB-table form)**: `src/domain/models/app/pages/components/data-source.ts` → `SharedFilterBindingSchema` (the param-mapping companion) + `bindTo` + the additive `sharedFilter` field on `DataSourceSchema`
- **Schema (system rows-envelope form)**: `src/domain/models/app/pages/components/system-source.ts` → `SystemSourceSchema` carries `bindTo` + `sharedFilter` (the dynamic counterpart to its static `query`), reusing `SharedFilterBindingSchema`
- **Refused keys**: `dataSource.targetId` (`src/domain/models/app/pages/components/data-source-removed-keys.ts`) and the `filter` page action (`src/domain/models/app/pages/components/component-types/retired-values.ts`)
- **Runtime resolution**: a data/system source with `bindTo` + `sharedFilter` subscribes to the publisher's published params and merges them (restricted to `sharedFilter.params`, or the full bag) into every request to its `table` / `system.endpoint`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-LOAD-MORE: System source load more

_Cursor-driven "load more" for components bound to a cursor-paginated read endpoint._

> **Status**: `[x]` Complete
> **Decision**: DEC-081.

### Overview

Some system endpoints page with a cursor rather than a page number: `GET /api/admin/automations/runs`
and `GET /api/admin/forms/submissions` answer `{ items, nextCursor }` and report **no total**. A
component bound to one follows the cursor the response carries.

### Story

**As a** config author binding a component to a cursor-paginated system endpoint, **I want to** have
the component offer "load more" driven by the response's `nextCursor`, **so that** an operator can
reach rows past the first page .

### Behavior

- When a response carries a cursor, the component keeps it and offers a **load more** affordance;
  when it does not, no affordance is offered. The control's presence is derived from the RESPONSE,
  never declared optimistically by config.
- Loading more **appends**, preserving the rows already read and the active filter/sort/search — it
  is a continuation, not a re-query.
- The cursor is forwarded on the parameter the endpoint expects; `page=N` is not sent to a cursor
  endpoint.
- **Not a total.** A cursor envelope reports no count, so the component must not synthesize "x of
  N".
- A page-number endpoint keeps its page-number pager.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                              | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SYSTEM-LOAD-MORE-001 | A system source bound to a cursor endpoint offers a "load more" affordance when the response carries `nextCursor`                      | ✅     |
| APP-PAGES-SYSTEM-LOAD-MORE-002 | Activating it forwards the cursor (NOT `page=N`) and APPENDS the next rows to the ones already shown                                   | ✅     |
| APP-PAGES-SYSTEM-LOAD-MORE-003 | When the response carries no `nextCursor`, no affordance is offered: the end of the feed is reached, not merely asserted               | ✅     |
| APP-PAGES-SYSTEM-LOAD-MORE-004 | A cursor-bound component displays NO "x of N" total, since the envelope reports none. It must not synthesize the count the pager faked | ✅     |
| APP-PAGES-SYSTEM-LOAD-MORE-005 | Loading more preserves the active filter / sort / search: the continuation is scoped to the same query, not a re-query of everything   | ✅     |

### Implementation Notes

- **Not the gallery's `loadMore`.** `PaginationStyleSchema`
  (`src/domain/models/app/pages/components/data-source.ts`) offers
  `'numbered' | 'loadMore' | 'infinite'`, and the gallery's `loadMore` reveals rows **already
  fetched**. This story is a _fetch continuation_: it reaches rows the server has not sent yet.
- **Eco (R2)**: append-on-demand is lighter than eager full-feed loading; the next page is never
  fetched without being asked.

### Implementation References

- **Client parser**: `src/presentation/islands/hooks/use-system-source-fetch.ts` (`parseSystemEnvelope`, `buildSystemQueryString`)
- **Grid render gate**: `src/presentation/islands/data-table/island/view/data-table-view.tsx`, `src/presentation/islands/data-table/pagination/pagination-controls.tsx`
- **Schema**: `src/domain/models/app/pages/components/system-source.ts` (`SystemSourceSchema`), `src/domain/models/app/pages/components/component-types/data/table/schema.ts` (the `pagination` block)
- **E2E Spec**: `specs/pages/data-components/data-binding/system-source-load-more.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-ROUTE-PARAM: System source route param

**As a** developer,
**I want to** bind a system rows source and a filter to the matched route segment,
**so that** ONE page definition lists a different collection — or a differently scoped set of records — per URL.

### Configuration

A system source's `endpoint` and a filter can both take their value from the URL, so an object-scoped page lists the rows of whatever the URL names. A route value is useful at two places:

```yaml
# 1. `param` — the segment fills the endpoint's `:placeholder`
pages:
  - name: browse
    path: /items/:group
    components:
      - type: list
        props:
          id: group-rows
        dataSource:
          system:
            endpoint: /api/tables/:group/records
            param: group
            rowsKey: records
        listDisplay:
          itemTemplate:
            title: $record.name
```

```yaml
# 2. `$param.<name>` — the segment fills a filter on a DB-table binding
pages:
  - name: team
    path: /team/:owner
    components:
      - type: list
        props:
          id: owner-tasks
        dataSource:
          table: tasks
          filter:
            - field: owner
              operator: eq
              value: $param.owner
        children:
          - type: text
            content: $record.title
```

The second sits beside the `$currentUser.*` reference already in that position and resolves the same way — server-side, per request. The typed form `{ kind: routeParam, name: owner }` is equivalent; the string is sugar.

Both names must be declared by the page's own `path`. A name with no matching `:segment` cannot resolve to anything: the endpoint would be requested with a literal `:group` in it, and the filter would compare against an undefined value. Both fail SILENTLY at runtime, so both are decode errors naming the reference AND the path, and `sovrium validate` catches the typo offline.

`param` is deliberately absent from the named catalog (`app.systemSources[]`), which has no host page to validate a route name against.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                        | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-SYSTEM-ROUTE-PARAM-001 | The matched segment reaches the endpoint, which is never requested with a literal `:placeholder` | ✅     |
| APP-PAGES-SYSTEM-ROUTE-PARAM-002 | One page definition lists a different collection per URL                                         | ✅     |
| APP-PAGES-SYSTEM-ROUTE-PARAM-003 | A `$param` filter reference scopes a DB-table binding per URL                                    | ✅     |
| APP-PAGES-SYSTEM-ROUTE-PARAM-004 | A param the page path does not declare is refused at boot, naming the param and the path         | ✅     |

### Implementation Notes

- `SystemDetailSourceSchema.param` is deliberately NOT validated by this rule. It is dual-purpose — a clicked row's id key for a record drawer, a route parameter for a page-level `mode: single` — so a name that is not a route segment is legitimate there. The rows-source `param` has no bound record to take an id from, which is what makes it unambiguously a route name.
- The rule lives in `collectPageBindingViolations`, applied by `PagesSchema`; that file explains why it cannot sit on `PageSchema` without re-keying the published property universe.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/system-source.ts` → `param`
- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `RouteParamRefSchema`, `FilterValueSchema`
- **Normalizer**: `src/domain/models/app/pages/route-param-ref.ts`
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **E2E Spec**: `specs/pages/data-components/data-binding/system-source-route-param.spec.ts`

### Regression Test

| Spec ID                                   | Workflow                                                                                          | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SYSTEM-ROUTE-PARAM-REGRESSION` | A route-parameter-bound page reads a different collection per URL and refuses an undeclared param | `[ ]`  |

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-ROUTE-PARAM: Table route param

**As a** developer,
**I want to** bind a table to the table the URL names and derive its columns from that table,
**so that** ONE page definition becomes a records explorer over every table my app declares.

### Configuration

`dataSource.table` takes `$param.<name>`, and `columnsFrom: table` derives the columns, so one page shows whatever table the URL names.

```yaml
pages:
  - name: records
    path: /records/:table # declares the :table segment
    components:
      - type: table
        dataSource:
          table: $param.table # the segment names the table
        columnsFrom: table # one column per declared field of it
```

A literal name is still cross-validated against `app.tables` at boot. A route reference deliberately is not, and cannot be — which table `/records/:table` binds to is a fact about the request. The only offline question worth asking is whether the page's own `path` declares the segment, and that one IS asked.

`columnsFrom: table` derives one column per declared field, in declaration order, **honouring field-level read permissions**: a field the caller may not read yields no column, and its value never reaches the HTML. Derivation must not become a way around a permission.

### Why not a system source instead

Re-binding the grid to a system source over `/api/tables/:table/records` looks equivalent and is not. The `_canCreate` gate, the record drawer, saved views and density all resolve against a declared table, which a response shape is not, so a system source renders rows and silently drops the record-CRUD the grid exists for.

### Where the CRUD lives

A grid whose columns are derived is read in place and edited in the record drawer: every derived column is non-editable, so no cell turns into an input and no add-row trails the grid. Creation is a composed control that opens the drawer in create mode, and a row opens its record there — both bound to the same `$param.table` the grid reads, so the drawer follows the URL exactly as the columns do.

```yaml
components:
  - type: button
    content: New record
    action: { action: openSheet, component: record-drawer }
  - type: table
    dataSource: { table: $param.table }
    columnsFrom: table
    onRowClick: { action: openSheet, component: record-drawer }
  - type: sheet
    id: record-drawer
    dataSource: { table: $param.table }
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                              | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TABLE-ROUTE-PARAM-001 | One page definition renders a different table, with that table's columns, per URL                                                                                                                                      | ✅     |
| APP-PAGES-TABLE-ROUTE-PARAM-002 | The route-bound grid keeps the record-CRUD a system source would drop: a composed create control opens the record drawer in create mode for the table the URL names, and a row opens that table's record in the drawer | ✅     |
| APP-PAGES-TABLE-ROUTE-PARAM-003 | A segment naming no declared table 404s rather than rendering an empty grid                                                                                                                                            | ✅     |
| APP-PAGES-TABLE-ROUTE-PARAM-004 | A field the caller may not read yields no column                                                                                                                                                                       | ✅     |
| APP-PAGES-TABLE-ROUTE-PARAM-005 | `columnsFrom` beside authored `columns` is refused at boot                                                                                                                                                             | ✅     |
| APP-PAGES-TABLE-ROUTE-PARAM-006 | `columnsFrom` over a system source is refused at boot, saying why                                                                                                                                                      | ✅     |

### Implementation Notes

- "This table does not exist" and "this table is empty" must not look the same to an operator staring at a grid with no rows — hence 404 rather than an empty render.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `table`
- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` → `columnsFrom`
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **E2E Spec**: `specs/pages/data-components/data-binding/table-route-param.spec.ts`

### Regression Test

| Spec ID                                  | Workflow                                                                                                                | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-TABLE-ROUTE-PARAM-REGRESSION` | A records explorer reads any declared table per URL, honours field permissions, and refuses an incoherent column source | `[ ]`  |

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-ROUTE-PARAM-BEYOND-ROWS: Route param beyond rows sources

**As a** developer,
**I want to** resolve `$param.<name>` everywhere a string is, not only in a rows binding,
**so that** an object-scoped page can interpolate its selection into action URLs, upload targets and island props.

### Configuration

`$param` reaches beyond a rows endpoint's `:placeholder` and a `dataSource.filter[].value`. Those cover reading; an object-scoped surface also has to WRITE — it interpolates the selection into an upload target and into per-row download and delete URLs — and it has to hand the selection to an island through serialised props.

```yaml
pages:
  - name: bucket-files
    path: /buckets/:bucket
    components:
      - type: file-upload
        uploadAction: /api/admin/buckets/$param.bucket/files
      - type: table
        dataSource:
          table: documents
          filter: [{ field: bucket, operator: eq, value: $param.bucket }]
        columns:
          - field: filename
          - type: actions
            actions:
              - label: Delete
                action:
                  type: fetch
                  method: DELETE
                  url: /api/buckets/$param.bucket/files/$record.filename
```

The substitution walks every STRING LEAF of the page, exactly as the `$query.<name>` pass already does. That symmetry is the design: a reference is legal wherever a string is, and is checked wherever a string is. Enumerating the keys a route value is useful in means the validation silently stops firing every time a new one is added — a gap that fails the same way the thing it validates does.

Substitution happens SERVER-SIDE, before island props are serialised. A reference reaching the client would be sent straight back to the server as literal text.

### Deliberately not substituted

| Position                                      | Why                                                                                                                             |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `app.systemSources[]`                         | A catalogue entry has no host page whose `path` could declare the segment — the same reason `param` is absent from that schema. |
| `dataSource.system.endpoint`'s `:placeholder` | A DIFFERENT grammar with its own resolver, mirroring the client's `buildDetailEndpointUrl`.                                     |

**`page.meta` is in reach.** A page's title and description resolve `$param.*` and `$app.*`, directly and inside the `$t:` translation they name (`-006`, and `APP-PAGES-APP-VARS-014` for `$app`), so an object page's browser tab names its object. `$query.*` stays out of the head.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-PARAM-BEYOND-ROWS-001 | A row action URL is requested with the matched segment, never the literal reference                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-002 | An upload target carries the matched segment                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-003 | Serialised island props receive the matched segment                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-004 | Substitution is server-side: no reference survives into the delivered HTML                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-005 | A reference the path does not declare is refused at boot, naming it and the path                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-006 | A page's `meta.title` and `meta.description` name the matched segment, whether the reference is spelled in the page or arrives inside the `$t:` translation the title names, in the server's response and in the live tab                                                                                                       | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-007 | A stored file whose key names folders is requested under those folders by a row action addressed `/api/buckets/<bucket>/files/$record.<field>`: each part of the key is written as one path segment                                                                                                                             | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-008 | A matched segment is written into an address as one segment, in an upload target and in the address a row action requests alike                                                                                                                                                                                                 | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-009 | A matched segment that begins an address in HTML content (`href`, `src`, `srcset`, `action`) is written only when it is a web address or a path on this site, and the address is left empty otherwise                                                                                                                           | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-010 | A matched segment a placement passes to a template, which begins an address in the template's content, is written only when it is a web address or a path on this site                                                                                                                                                          | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-011 | A matched segment that begins a link's address or an image's source is written only when it is a web address or a path on this site                                                                                                                                                                                             | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-012 | A matched segment that begins a badge's link or an avatar's picture is written only when it is a web address or a path on this site                                                                                                                                                                                             | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-013 | `sovrium validate` refuses a value placed in HTML content where it is read as script, CSS, a document, a name or an animation, says it would be written empty there, and names a data attribute as what to use instead; a value in text, an attribute value or at the head of an address validates                              | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-014 | A page placing a value in a script, a style element or attribute, an event handler or an inline document (`srcdoc`), on the page or through a template's value, does not start: the start names every such place and the data attribute to use; the same page placing the value in text, a data attribute and an address starts | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-015 | A page placing a value as a tag name, an attribute name or an SVG animation value does not start, naming each place; an unquoted address the check refuses is written as an empty address, and the author's next attribute stays its own                                                                                        | ✅     |
| APP-PAGES-PARAM-BEYOND-ROWS-016 | A reference carried inside a matched segment (`$record.code`) is written as text, never filled by a later pass                                                                                                                                                                                                                  | ✅     |

### Implementation Notes

- A matched segment that BEGINS an address (`-009` to `-012`) decides where the address goes, so it follows the rule a record value at the head of an address already follows: it is written only when it is a web address (`http` or `https`, no user name or password) or a path on this site, and the address is left empty otherwise. This holds in HTML content (`href`, `src`, each `srcset` candidate, `action`, `formaction`), in a template's content, in a component's address properties and in the address fields a component declares of its own (a badge's `href`, an avatar's `src`). A segment after the author's own text (`/go/$param.step`) is filled as before, because the author chose the scheme.
- A value filled into an author's HTML (`-013` to `-015`) belongs in text and in an attribute value, quoted or not, and at the head of an address under the check above. It is never written where the browser reads it as something else: inside a `<script>` or `<style>` element, a `style` attribute, an event handler (`on…`), an `srcdoc`, a tag name, an attribute name, or the `to`, `from`, `by` and `values` of an SVG `<set>` or `<animate>`. There it would be written empty, whatever the value, so `sovrium validate` and the start refuse it, naming the value, the place, and the safe way (DEC-1814): put the value in a data attribute (`data-step="$param.step"`) and read it from the script or the style, or use a component's property. The rule covers every value a page fills (`$param`, `$query`, `$record`, `$app`, the signed-in user, a template's own values) in a page's and a template's HTML content alike. An unquoted address the check refuses is written `href=""`, so the author's next attribute stays an attribute of its own.
- A value is filled once (`-016`): a reference a filled value carries (`/echo/$record.code`) is written as text, and no later pass reads it.
- In text, a prop or a filter value the matched segment is written as it reads. In an address a request is sent to (a `fetch` action's `url`, an `uploadAction`, a form's `endpoint.url`, a toast's `actionUrl`) it is written as ONE value: one path segment in the path, one query value in the query (`-008`). A value that cannot be one sends nothing, and the action takes its error path. The key of a stored file in `/api/buckets/<bucket>/files/<key>` is the one value that keeps the folders it names (`-007`).

### Implementation References

- **Resolver**: `src/presentation/render/resolve/route-param-binding.ts`
- **Normalizer**: `src/domain/models/app/pages/route-param-ref.ts`
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **E2E Spec**: `specs/pages/data-components/data-binding/route-param-beyond-rows-sources.spec.ts`

### Regression Test

| Spec ID                                  | Workflow                                                                                                 | Status |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-PARAM-BEYOND-ROWS-REGRESSION` | An object-scoped page interpolates its selection into every position and refuses an undeclared reference | `[ ]`  |

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-WINDOW: Relative window

**As a** developer,
**I want to** declare a relative look-back window, selectable from the URL and readable in a data-source query,
**so that** an analytics surface can ask its readers for "the last seven days, ending now".

### Configuration

The analytics readers require absolute ISO `from` / `to`. A `dataSource.system.query` value is a static literal, and `$query.period` substitutes the preset id `7d`, which is not a timestamp. So `page.query` gets a surface a period SELECTOR and no period.

```yaml
pages:
  - name: analytics
    path: /analytics
    window:
      param: period # URL key, default 'period'
      default: 7d
      presets:
        - { id: 24h, granularity: hour, label: last 24 hours }
        - { id: 7d }
        - { id: 30d }
    components:
      - type: chart
        dataSource:
          system:
            endpoint: /api/analytics/overview
            query:
              from: $window.start
              to: $window.end
              granularity: $window.granularity
      - type: text
        element: p
        content: Measured over the $window.label.
```

Five references, and no more: `$window.start`, `$window.end`, `$window.granularity`, `$window.label`, `$window.id`. They resolve ONCE per render — panels each reading the clock for themselves would drift their windows apart by however long the render took, and a surface reporting two periods at once invites the operator to compare them.

`granularity` and `label` derive from the span when a preset declares neither (`≤ 48h → hour`, `≤ 90d → day`, otherwise `week`; `7d → "last 7 days"`), and either may be overridden.

### Why a closed preset list rather than an expression

`from: $now-7d` is refused on two counts. It is the first line of a config language nothing can typecheck, bound or enumerate — `$now-7d+1h` and `$startOfMonth` are the next two requests. And `$now` moves continuously, so every request resolves a distinct interval and mints a distinct cache entry. A closed list keeps the reachable set at `presets.length`, which is the bound `page.query` already buys.

Preset ids are spans: a positive integer plus `h`, `d` or `w`. Months and years are absent because neither has a fixed length — `1m` back from March 31st has no single defensible answer, and a window whose span depends on which month it is asked in cannot be reasoned about from the config.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                               | Status |
| ----------------------------- | --------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RELATIVE-WINDOW-001 | `$window.start` and `$window.end` reach the query as ISO instants, never as the literal | ✅     |
| APP-PAGES-RELATIVE-WINDOW-002 | Selecting a wider preset widens the interval against the same end                       | ✅     |
| APP-PAGES-RELATIVE-WINDOW-003 | Granularity resolves per preset, declared or derived                                    | ✅     |
| APP-PAGES-RELATIVE-WINDOW-004 | The surface says which window it is showing, and marks the active preset                | ✅     |
| APP-PAGES-RELATIVE-WINDOW-005 | An undeclared preset falls back to the default and answers 200                          | ✅     |
| APP-PAGES-RELATIVE-WINDOW-006 | A default naming no declared preset is refused at boot, listing the ids                 | ✅     |
| APP-PAGES-RELATIVE-WINDOW-007 | A preset id that is not a span is refused at boot, naming the grammar                   | ✅     |

### Implementation Notes

- **Caching.** A page declaring `window` renders a function of the clock, so its cache key carries the resolved preset id AND a minute-coarsened `end`. Both halves are load-bearing: without the id, `?period=30d` is served `7d`'s bytes; without the clock term, an entry written at 09:00 still claims to end "now" at 17:00. Coarsening is what keeps the second term bounded to one live entry per preset, and caps staleness at 60 seconds — below the finest bucket any of these windows reports at.
- `window.param` may not shadow a declared `page.query` property: one URL key cannot carry two independent allow-lists, and whichever resolver ran second would win.
- A figure is indistinguishable at any window — 412 over seven days and 412 over all time are the same three digits — which is why `$window.label` exists and why a surface should say its window out loud.

### Implementation References

- **Schema**: `src/domain/models/app/pages/window.ts` → `PageWindowSchema`
- **Resolver**: `src/domain/models/app/pages/window-props.ts`
- **Validation**: `src/domain/models/app/pages/page-binding-validation.ts`
- **E2E Spec**: `specs/pages/data-components/data-binding/relative-window.spec.ts`

### Regression Test

| Spec ID                                | Workflow                                                                                                     | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-RELATIVE-WINDOW-REGRESSION` | An analytics surface reads a real interval per preset, names its window, and refuses an unselectable default | `[ ]`  |

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-DATE-FILTER: Relative date filter

**As a** developer,
**I want to** filter a data component on dates relative to the day it is read — today, two weeks from today, the start of this month —
**so that** "due soon", "overdue", "this month" and "ending within 30 days" are views of a table rather than flags someone has to recompute.

### Configuration

```yaml
components:
  - type: table
    dataSource:
      table: tasks
      filter:
        - { field: due_on, operator: gte, value: $today }
        - { field: due_on, operator: lte, value: $today+14d }
  - type: list
    dataSource:
      table: tasks
      filter:
        - { field: due_on, operator: lt, value: $today }
  - type: kpi
    dataSource:
      table: invoices
      filter:
        - { field: issued_on, operator: gte, value: $startOfMonth }
        - { field: issued_on, operator: lt, value: $startOfNextMonth }
```

The tokens are a CLOSED grammar, resolved once per request to a calendar day and compared with a `date` or `datetime` field:

- `$today`, and `$today+N` / `$today-N` with a unit of `d` (days) or `w` (weeks);
- `$startOfMonth` and `$startOfNextMonth`, the anchors a "this month" view needs.

Months and years are anchors, never offsets: neither has a fixed length, so `$today+1m` has no single defensible answer and is refused at boot, with the grammar in the message. So is any other value beginning with `$today` or `$startOf`.

### Relative instants: `$now`

A monitoring view asks "the last hour", not "since midnight": `$today-1d` reaches back to the start of yesterday, up to 48 hours. The `$now` tokens name an instant instead of a day, in the same closed grammar:

- `$now`, and `$now+N` / `$now-N` with a unit of `m` (minutes), `h` (hours), `d` (days) or `w` (weeks);
- compared with a `datetime` field — a `date` field keeps the `$today` family.

```yaml
components:
  - type: table
    dataSource:
      table: checks
      filter:
        - { field: checked_at, operator: gte, value: $now-1h }
```

Each is resolved once per request, on the server, to an ISO 8601 instant in UTC, rounded down to the minute (`2026-10-09T14:30:00.000Z`), on both dialects. Every token in one request reads the same instant, and a development server's pinned clock (`SOVRIUM_DEV_CLOCK`) answers for it, as it does for `$today`. Months and years stay out for the reason they stay out of `$today`. A value beginning with `$now` that is not a token of the grammar — `$now-1y`, `$now-90s` — is refused at boot, and with a `400` by the records API, naming the tokens that exist.

**Not a replacement for `page.window`.** A page whose reader picks the window ("1 hour / 24 hours / 7 days") declares `page.window` and filters on `$window.start`, which already resolves into a `dataSource.filter` value. `$now` serves the cases the window cannot: a fixed window that is not the reader's choice (an "errors in the last hour" tile beside a seven-day chart on the same page), and a client of the records API, which has no page.

### Why this is not the expression the relative window refuses

The relative window (`US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-WINDOW`) refuses `from: $now-7d` for two reasons: an open expression nothing can typecheck or bound, and a value that moves continuously and mints a cache entry per request. Neither holds here. The grammar is closed and decoded at boot, so a typo fails `sovrium validate` rather than filtering on nothing; and the resolved value is a DAY, so a page that uses the tokens changes at most once per day, which bounds its cache the way the window's minute-coarsened end bounds its own. The two stay separate on purpose: the window serves an analytics surface a look-back interval on the URL; these tokens serve a table view a fixed rule about dates.

The `$now` tokens keep both properties: their grammar is just as closed and decoded at boot, and the instant is rounded down to the minute, so a view that uses one changes at most once a minute — exactly the bound the window's minute-coarsened end gives a cached rendering.

### Why a filter and not a formula

A `formula` over `CURRENT_DATE` meets two walls. A formula is computed when the ROW is saved, so a task flagged "not overdue" yesterday still says so today; and date arithmetic is not portable (`date(x, '+30 day')` on SQLite against `x + interval '30 days'` on PostgreSQL). The day belongs to the request, not to the row.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                  | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RELATIVE-DATE-001          | `$today` and `$today+14d` bound a filter to the days from today to fourteen days out, resolved on the day of the request                                   | ✅     |
| APP-PAGES-RELATIVE-DATE-002          | A filter `lt $today` lists exactly the records dated before today and nothing dated today                                                                  | ✅     |
| APP-PAGES-RELATIVE-DATE-003          | `$startOfMonth` and `$startOfNextMonth` bound a filter to the calendar month of the request                                                                | ✅     |
| APP-PAGES-RELATIVE-DATE-004          | The same view lists the same records on SQLite as on PostgreSQL                                                                                            | ✅     |
| APP-PAGES-RELATIVE-DATE-005          | A relative token outside the grammar (`$today+1m`) is refused at boot, naming the value and the tokens that exist                                          | ✅     |
| APP-PAGES-RELATIVE-DATE-006          | The records API answers 400 to a relative token outside the grammar in `?filter=`, naming the value and the tokens that exist                              | ✅     |
| APP-PAGES-RELATIVE-DATE-REGRESSION   | A team lead reads what is due soon, what is late and what is due this month                                                                                | ✅     |
| APP-PAGES-RELATIVE-DATE-REGRESSION-2 | The same views answer the same on SQLite, and its records API refuses a token outside the grammar                                                          | ✅     |
| APP-PAGES-RELATIVE-DATE-007          | `$now-1h` bounds a datetime filter to the last hour, resolved at the request, the same on SQLite and on PostgreSQL                                         | ✅     |
| APP-PAGES-RELATIVE-DATE-008          | `$now-24h` and `$now-7d` bound a view by elapsed time, so a check 30 hours old is in the last 7 days and not in the last 24 hours                          | ✅     |
| APP-PAGES-RELATIVE-DATE-009          | A `$now` token outside the grammar (`$now-1y`) is refused at boot, naming the value and the tokens that exist                                              | ✅     |
| APP-PAGES-RELATIVE-DATE-010          | The records API resolves `$now-1h` in `?filter=` at the request, and answers 400 to a `$now` token outside the grammar                                     | ✅     |
| APP-PAGES-RELATIVE-DATE-REGRESSION-3 | An operator reads the checks of the last hour, the last day and the last week, and a mistyped window is refused                                            | ✅     |
| APP-PAGES-RELATIVE-DATE-011          | In an instance set to Paris, `$today` on a page names the Paris day: at 00:30 in Paris the view lists what is due on the 25th, on SQLite and on PostgreSQL | ✅     |
| APP-PAGES-RELATIVE-DATE-012          | The records API reads `$today` in the instance's zone, ahead of UTC in Paris and behind it in Los Angeles, on SQLite and on PostgreSQL                     | ✅     |
| APP-PAGES-RELATIVE-DATE-013          | `$today+1d`, `$today-1w`, `$startOfMonth` and `$startOfNextMonth` count from the instance's day: at 01:00 on 1 December in Auckland the month is December  | ✅     |
| APP-PAGES-RELATIVE-DATE-014          | Against a `datetime` field, a day token starts at the instance zone's midnight: in Paris, `$today` begins at 23:00 UTC on the 24th                         | ✅     |
| APP-PAGES-RELATIVE-DATE-015          | With no instance zone the day tokens name UTC days, and under a zone `$now-1h` still names the same instant                                                | ✅     |
| APP-PAGES-RELATIVE-DATE-016          | A day token against a `datetime` read through a link starts at the same midnight as against the field itself, on SQLite and on PostgreSQL                  | ✅     |

### Implementation Notes

- **The day is the instance's calendar day** (DEC-1699): the day of `SOVRIUM_TIMEZONE`, else UTC. Against a moment (`datetime`, `created-at`, `updated-at`, `deleted-at`), a day token is the instant its day begins in that zone. `$now` names the same instant in every zone.
- **PostgreSQL masks the gap for one token.** Its own date parser reads the literal `'$today'` as its `'today'` keyword, so an `lt $today` filter "works" on PostgreSQL with no resolution at all, and fails on SQLite. `-002` runs on SQLite for that reason; the resolution happens in the engine and is never left to a dialect's parser.
- **Where it resolves.** Beside the `$currentUser` pass that already turns filter tokens into values per request (`src/presentation/render/resolve/current-user-filter-pass.ts`), and in the records API path the islands read through, so a server-rendered view and a browser-fetched one agree.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` → `FilterValueSchema` (the tokens are strings; the grammar is checked at decode)
- **E2E Spec**: `specs/pages/data-components/data-binding/relative-date-filter.spec.ts`
- **`$now` (DEC-463)**: the grammar in `src/domain/models/app/pages/components/relative-date-filter.ts` (`RELATIVE_DATE_GRAMMAR`, the claim test and the refusal, a resolver that takes the request's instant rather than its day), the per-request pass in `src/presentation/render/resolve/current-user-filter-pass.ts`, and the records API path in `src/presentation/api/tables/list-records-filter.ts`, which the aggregate read shares. On SQLite a `datetime` is compared as ISO 8601 text, so the resolved instant is written in the stored form (`2026-10-09T14:30:00.000Z`)

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST: Table bound list

**As a** developer,
**I want to** bind a `list` to a table and have it render one item per record from my `listDisplay.itemTemplate`, wherever the list sits on the page,
**so that** a catalogue, a feed or a directory is a few lines of config rather than an empty box that says nothing went wrong.

### Overview

A `list` with `dataSource: { table }` and a `listDisplay.itemTemplate` mounts its island and renders its rows at the top level of a page and nested in containers alike: a page that lays out a catalogue puts the list inside its column.

Three pieces carry it: `isListIslandMode` (`src/presentation/render/registry/list-island-mode.ts`) is the predicate every call-site agrees on, `buildListIslandProps` (`data-source-rows.ts`) stamps `_listIslandMode` / `_listDataSource` / `_listDisplay`, and `renderListIsland` (`special-components.tsx`) emits the `data-island="list"` host, where `ListIsland` fetches and renders.

The item DOM is the one `islands/search/search-list-renderers.tsx` emits: `li[data-list-item]`, `span[data-list-title]`, `span[data-list-subtitle]`, `span[data-list-badge]`, `[data-list-meta="<field>"]`.

```yaml
components:
  - type: list # renders its rows
    props: { id: top-level }
    dataSource: { table: products }
    listDisplay:
      itemTemplate: { title: '$record.name', subtitle: '$record.summary' }
  - type: container
    children:
      - type: list # renders its rows the same way
        props: { id: nested }
        dataSource: { table: products, limit: 2 }
        listDisplay:
          itemTemplate: { title: '$record.name', subtitle: '$record.summary' }
          loadMore: button # offers the rows past the first page
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                            | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-LIST-BIND-001                 | A table-bound list inside a container mounts its island and renders one item per record                                                                                                                                                                                              | ✅     |
| APP-PAGES-LIST-BIND-002                 | A nested list renders the title, subtitle, badge and metadata its template declares                                                                                                                                                                                                  | ✅     |
| APP-PAGES-LIST-BIND-003                 | `loadMore: button` reveals the records beyond the first page                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-LIST-BIND-004                 | A system-bound list offers `loadMore` only when its binding declares `totalKey`                                                                                                                                                                                                      | ✅     |
| APP-PAGES-LIST-BIND-005                 | A table-bound list draws at most `listDisplay.maxItems` rows                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-LIST-BIND-006                 | A capped list stops offering Load more once it reaches the cap, not one click later                                                                                                                                                                                                  | ✅     |
| APP-PAGES-LIST-BIND-007                 | A table-bound list placed through a component reference mounts its island and renders its rows                                                                                                                                                                                       | ✅     |
| APP-PAGES-LIST-BIND-008                 | A table-bound list nested inside a referenced component mounts its island when the reference itself is nested                                                                                                                                                                        | ✅     |
| APP-PAGES-LIST-BIND-009                 | Item metadata is displayed in the format each metadata field declares                                                                                                                                                                                                                | ✅     |
| APP-PAGES-LIST-BIND-REGRESSION          | A reader browses a table-bound catalogue laid out inside a container                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-LIST-BIND-REGRESSION-2        | A reader browses a catalogue whose list is placed through component references                                                                                                                                                                                                       | [ ]    |
| APP-PAGES-LIST-BIND-REGRESSION-3        | A reader scans a list whose metadata is formatted                                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-LIST-BIND-010                 | A table-bound list names its type on its island host, as every other data island does                                                                                                                                                                                                | ✅     |
| APP-PAGES-LIST-BIND-011                 | The class an author puts on a table-bound list lands on its island host                                                                                                                                                                                                              | ✅     |
| APP-PAGES-LIST-BIND-012                 | An item slot bound to a `user` field shows the account name, not the user id                                                                                                                                                                                                         | ✅     |
| APP-PAGES-LIST-BIND-013                 | An item slot bound to a relationship with a `displayField` shows its label, and one without keeps the key                                                                                                                                                                            | ✅     |
| APP-PAGES-LIST-BIND-REGRESSION-4        | A reader scans an account list that names its owners and companies                                                                                                                                                                                                                   | [ ]    |
| APP-PAGES-LIST-BIND-014                 | A list item's badge bound to a coloured option paints the colour the grid cell paints for the same value, and an option without a colour stays the same neutral chip on both                                                                                                         | ✅     |
| APP-PAGES-LIST-BIND-015                 | A `currency` metadata on a list item reads in the field's currency and precision, in the page language, as the grid cell prints it                                                                                                                                                   | ✅     |
| APP-PAGES-LIST-BIND-016                 | A list with `onRowClick: openSheet` opens the clicked item's record in that drawer and writes `?record=<id>` into the address, as a grid row click does                                                                                                                              | ✅     |
| APP-PAGES-LIST-BIND-017                 | A list with `onRowClick: navigate` follows the path with the clicked item's `$record` values                                                                                                                                                                                         | ✅     |
| APP-PAGES-LIST-BIND-REGRESSION-5        | A reader scans a deal list in colour and in euros and opens a deal from it                                                                                                                                                                                                           | [ ]    |
| APP-PAGES-LIST-BIND-018                 | A data-bound list with no rows shows its `listDisplay.emptyMessage`, whether its items are drawn from an item template or from `children`                                                                                                                                            | ✅     |
| APP-PAGES-LIST-BIND-REGRESSION-6        | A reviewer with nothing to review is told so                                                                                                                                                                                                                                         | [ ]    |
| APP-PAGES-LIST-BIND-019                 | A `currency` metadata entry on a plain number field reads in the currency its `options.currency` names, never in the US-dollar fallback                                                                                                                                              | ✅     |
| APP-PAGES-LIST-BIND-REGRESSION-7        | A reader scans a grants list whose budgets read in euros                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-LIST-BIND-020                 | A `short-date` metadata entry of the current year shows the month and the day only, and one of another year keeps its year, as a grid cell does                                                                                                                                      | ✅     |
| APP-PAGES-LIST-BIND-REGRESSION-8        | A reader scans what goes out this year without the year                                                                                                                                                                                                                              | [ ]    |
| APP-PAGES-LIST-BIND-021                 | A list whose `listDisplay.loadMore` is `infinite` loads the next page as the reader scrolls to the last item, keeps a Load more control for the keyboard, and announces how many records are loaded                                                                                  | ✅     |
| APP-PAGES-LIST-BIND-INFINITE-REGRESSION | A reader scrolls the whole catalogue in one list                                                                                                                                                                                                                                     | [ ]    |
| APP-PAGES-LIST-BIND-022                 | A data-bound list inside the row of another list draws its own records in every outer row, filtered or not, as it does at the top of the page, while a child with no binding keeps the outer row's record                                                                            | ✅     |
| APP-PAGES-LIST-BIND-023                 | A nested list reads its own filter, and one whose table holds no row draws its empty message rather than an empty row                                                                                                                                                                | ✅     |
| APP-PAGES-LIST-BIND-024                 | A list item whose click navigates holds one link named after the item's title, to the path the click follows: it is the item's one tab stop and Enter follows it                                                                                                                     | ✅     |
| APP-PAGES-LIST-BIND-025                 | A list nested in each row of another list keeps its own sort and limit in every row, shows its empty message in a row it has nothing for, and draws only the records its reader may read                                                                                             | ✅     |
| APP-PAGES-LIST-BIND-026                 | A list nested in each row of another list costs the page the same number of database statements however many rows it fills, and reads no record of a row the page does not draw                                                                                                      | ✅     |
| APP-PAGES-LIST-BIND-027                 | On an app with no `auth` block, a page over a table whose read rule hides some rows reads only the rows it draws, and costs no more than the same page over a table holding only the rows the visitor may read, while showing the same records and the same count as the records API | ✅     |
| APP-PAGES-LIST-BIND-028                 | On an app with sign-in, a page over a table whose read rule hides some rows reads only the rows it draws, for a visitor who is not signed in and for a signed-in reader whose rule names her, and shows each what the records API serves her                                         | ✅     |
| APP-PAGES-LIST-BIND-029                 | A list nested in each row of another list, over a table whose read rule hides some rows, costs no more rows than the same nested list over a table holding only the rows its reader may read, and draws the same records in every row                                                | ✅     |
| APP-PAGES-LIST-BIND-030                 | A list inside each row of another list whose `dataSource.fields` names the fields it shows, `id` among them, draws each row's records with those fields                                                                                                                              | ✅     |
| APP-PAGES-LIST-BIND-031                 | A list or a container drawing rows on the server with no `limit` and no page size draws at most 1,000 rows, reads no more from the database, and ends with a line giving the number its reader may read, never the table's total                                                     | ✅     |
| APP-PAGES-LIST-BIND-032                 | A list nested in each row of another list, with no `limit` of its own, draws at most 100 rows in each row and says how many of that row's records its reader may read                                                                                                                | ✅     |
| APP-PAGES-LIST-BIND-033                 | `$record.<user field>.name` in a list row prints the name of the account the field holds, for a reader who may read the field, the bare `$record.<user field>` keeps printing that name, and a field holding no account prints nothing                                               | ✅     |
| APP-PAGES-LIST-BIND-034                 | `$record.<user field>.name` prints nothing of the account, neither its name nor its id, to a reader the field is hidden from                                                                                                                                                         | ✅     |
| APP-PAGES-LIST-BIND-035                 | A metadata entry on a select field prints the option label in the page language, as the grid cell does, and an option with no label prints its value                                                                                                                                 | ✅     |

### A list in every row, read once (`-025`, `-026`)

A list nested in each row of another list ("the books of this author") is read once per page, narrowed to the parent rows the page draws, and each row draws what its own read would have drawn (DEC-1315).

`-025` holds that each row keeps the nested list's own sort and `limit`, that a row with no child shows the empty message, and that a child the reader's row rule hides is never drawn, even when it sorts first. `-026` measures the cost through the opt-in database counters (`SOVRIUM_DB_QUERY_HEADER=on`): the page of ten authors costs the statements the page of two costs, and the rows it reads stay bounded by the authors on the page, with 300 books of other authors in the table. A statement count alone cannot see a batched read that drops its narrowing, since one statement reading 309 rows costs what one reading 9 does.

### A list over a table with a read rule (`-027` to `-029`)

A server-drawn read (DEC-1331) asks the database for the rows the read rule admits its reader, with the projection the records list already uses, then pages, sorts and counts there. The rows, their order and the totals a reader sees do not change: they are the records API's, for her. The criteria measure it relatively, with `X-Sovrium-Db-Rows`: a page over the ruled table costs no more rows than the same page over a table holding only the rows its reader may read, and a five-row list stays under 50 rows read on a 1,200-row table.

### Every server-drawn list is bounded (`-031`, `-032`)

The engine bounds a list or a container drawing rows from `children` with neither `limit` nor `pagination` (DEC-1709): at most 1,000 rows per component, at most 100 per copy nested in another's rows, read as that window from the database. When more rows are readable, the component ends with one line saying how many it shows of how many the reader may read; the number is hers, under the binding's filter and the table's read rule, never the table's total. `-031` measures the read with `X-Sovrium-Db-Rows` on a 2,400-row table of which a visitor may read 1,200; `-032` checks the per-row bound on a nested list.

### A person's name through a user field (`-033`, `-034`)

A `user` field stores an account. `$record.<field>.name` names that account, as a grid cell or a record value shows it, and the bare `$record.<field>` prints the same name. Only a reader who may read the field is told: to a reader the field is hidden from, the page prints nothing of the account, neither its name nor its id (`-034`). A field holding no account prints nothing, as a missing field does. Other properties of an account are not read this way.

### A select in the metadata (APP-PAGES-LIST-BIND-035)

A `metadata` entry over a `single-select` prints the option's label in the page language, as the item's title and badge slots, the grid, a board card and a form do; an option that declares none prints its value.

### Infinite scroll (APP-PAGES-LIST-BIND-021)

With `listDisplay.loadMore: infinite`, a sentinel after the last item drives the same continuation the Load more button spends, as on the grid: the next page loads as the reader scrolls to the last item, the Load more button stays for a reader without a pointer, and a polite status announces how many records are loaded. The next page is asked for only once the reader has scrolled, so a first page that already fits on screen stays as it is, its Load more button reaching the rest.

### Formatted metadata (APP-PAGES-LIST-BIND-009)

Each `listDisplay.itemTemplate.metadata[].format` goes through the same formatter a table column's `format` uses, in the page language.

### A currency for a number that declares none (APP-PAGES-LIST-BIND-019)

A field declared as `currency` carries its own code, and the list prints it (`-015`). A plain `number` or `decimal` column carries none, so a metadata entry takes `options: { currency: <ISO 4217 code> }`, the KPI's spelling. It applies where the field declares no currency of its own; a `currency` field keeps the code it declares, because a money column has one currency and printing its amounts under another code would mislabel them. A lowercase or non-ISO code is refused at decode.

```yaml
components:
  - type: list
    props: { id: grant-list }
    dataSource: { table: grants } # budget is a plain `number` field
    listDisplay:
      itemTemplate:
        title: '$record.funder'
        metadata:
          - field: budget
            format: currency
            options: { currency: EUR } # prints €48,000.00, not $48,000.00
```

An item opens its record through `onRowClick` (`openSheet` or `navigate`, `-016` / `-017`; the property is `onRowClick`, as on a grid, not `onItemClick`), and an item slot bound to a `user` field prints the account's name (`-012`).

### Found by its type, sized by its author, read in labels (APP-PAGES-LIST-BIND-010..013)

- **010 — the host names its type.** The list's island host carries `data-component-type` as well as `data-component="list"`, like every other data island host.
- **011 — the author's class is kept.** `props.className` reaches the host, so a config can size or place the list inside its column.
- **012 / 013 — slots print labels.** The list reads labels the way every other read surface does (the one label resolution of DEC-175): a person's display name for a `user` field, the `displayField` value for a relationship that declares one, and the key otherwise. `013` carries the control: a relationship with no `displayField` prints its key.

### Through a component reference (APP-PAGES-LIST-BIND-007..008)

A list declared once in `app.components` and placed by `{ component: <name> }` mounts like one written on the page: at the top level, inside a page container, and when the referenced template itself nests the list in a container. Every block `sovrium library add` installs reaches the page as a reference, so a data-bound list can ship as a library block. Each spec renders the identical list inline beside the reference as its control.

### E2E spec ID → file mapping

| Spec ID range                                                                      | Spec file                                                           |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| APP-PAGES-LIST-BIND-001 .. -035 + -BIND-REGRESSION, -REGRESSION-2 .. -REGRESSION-8 | `specs/pages/data-components/data-binding/table-bound-list.spec.ts` |

### A list item reads like its grid row and opens its record (`-014` … `-017`)

The badge follows the one-rendering rule for option values (DEC-184), the amount the money rule (DEC-182), and the click takes the grid's two verbs (DEC-189).

### An empty list says so (`-018`)

A list with no rows shows its `emptyMessage`, whether it is drawn from an item template or from `children` (DEC-206). Pointer: the children expansion in `src/presentation/render/resolve/data-source-rows.ts`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/list/index.ts` — `listFields` carries `dataSource` (via `dataBoundFields`), `search` and `listDisplay`.
- **Where a list becomes an island**: `src/presentation/render/registry/list-island-mode.ts` names the call-sites (the resolver, the page renderer's `selfNeedsIslands`, and `DynamicPage`'s island detection), which all descend into `children`.
- **`loadMore`**: `useListRecords` (`src/presentation/islands/list/use-list-records.ts`) reads one page at a time through the shared `useRecordsPagesQuery`; a list declaring `dataSource.limit` receives that many items and `listDisplay.loadMore: button` spends the next page, while a list declaring none receives the whole set up-front. The control is the ONE `LoadMoreButton` (`src/presentation/islands/parts/load-more-button.tsx`) the grid and the gallery also draw, so the three surfaces offer the same button.

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-VIEW-OR-TABLE: View or table binding

**As a** developer,
**I want to** bind every data component either to one of a table's views or directly to the table, the same way on each,
**so that** a way of looking at my records is declared once, on the table, and a board, a calendar and a grid can each show it without carrying their own copy of the filter, sort and grouping.

**Status**: `[x]` Complete — every data component reads through a view or the table, a list and a gallery draw the view's grouping, a binding to a view written as a query is refused (`-034`), and a view is the boundary of every road a page reads it by (`-035`..`-046`).

### Overview

A way of looking at a table is configuration declared on the table — one of its `views[]` — never a feature of a page component and never something a reader saves (DEC-268). Every data component that reads a table — `table`, `kanban`, `calendar`, `gallery`, `list`, `chart`, `kpi` — binds through `dataSource`:

- **to a view** — `dataSource: { table, view }`. The view owns the filter, the sort, the grouping and the visible fields, applied on the server; a `filter`, `sort` or `fields` written beside `view` is refused when the config loads, naming the view.
- **to the table** — `dataSource: { table }`, with the component's own optional `filter` and `sort`.

What a component keeps either way is how it draws the records: a grid's `columns`, a board's `kanbanGroupBy`, a calendar's `dateField`, a gallery's card fields, a chart's axes and series. A board, a calendar and a grid of the same records are three components, each with its own binding. A reader's search, filter and sort from a toolbar last for the visit and are stored nowhere.

The `table` component takes no key that switches, saves or reshapes what it shows: `views`, `viewLabels`, `kanbanGroupBy`, `dateField`, `groupBy` and the whole `toolbar` are each refused, with a message naming the replacement. There are no readers' saved views, shared views or table preferences.

```yaml
tables:
  - name: tasks
    fields:
      - { name: title, type: single-line-text }
      - { name: stage, type: single-select, options: [todo, doing, done, cancelled] }
      - { name: due_on, type: date }
      - { name: estimate, type: integer }
      - { name: archived, type: checkbox }
    views:
      - id: open_tasks
        name: Open tasks
        filters: { and: [{ field: archived, operator: isFalse, value: false }] }
        sorts: [{ field: due_on, direction: asc }]
        fields: [title, stage, due_on, estimate]
pages:
  - name: tasks
    path: /tasks
    components:
      - type: table
        dataSource: { table: tasks, view: open_tasks }
      - type: kanban
        dataSource: { table: tasks, view: open_tasks }
        kanbanGroupBy: { field: stage }
      - type: kpi
        dataSource: { table: tasks }
        kpiAggregate: { function: sum, field: estimate }
```

`matrix` and `graph` are left out: they read a graph-shaped read endpoint (nodes and edges) and bind no table (DEC-268).

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                                                              | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-001        | A grid bound to a view shows the view’s rows, in its order, and none of the fields it leaves out                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-002        | A grid bound directly to the table applies its own filter and sort, and reads every row they keep                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-003        | A board bound to a view lays out only the view’s records, in the columns its own kanbanGroupBy names                                                                                                                                                                                                   | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-004        | A board bound directly to the table lays out every record                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-005        | A calendar bound to a view places only the view’s records, on the dates its own dateField names                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-006        | A calendar bound directly to the table places every record that has a date                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-007        | A gallery bound to a view draws one card per record the view returns, in its order                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-008        | A gallery bound directly to the table draws a card for every record                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-009        | A list bound to a view draws one item per record the view returns, in its order                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-010        | A list bound directly to the table draws an item for every record                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-011        | A chart bound to a view plots only the records the view returns, along its own axes                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-012        | A chart bound directly to the table plots every record                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-013        | A KPI bound to a view totals only the records the view returns                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-014        | A KPI bound directly to the table totals every record                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-015        | A binding that repeats a filter, a sort or fields beside its view is refused, naming the view                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-016        | A table component carrying a removed view, switcher or grouping key is refused, and told what replaces it                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-017        | A grid toolbar asking for a saved-views menu, a switcher, a column toggle, a density toggle or a group-by picker is refused as a whole, and told what replaces each control                                                                                                                            | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-018        | Readers save no views and no table preferences: those routes no longer exist                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-019        | A signed-out visitor sees a board bound to a public view, with the view's records only                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-020        | A signed-out visitor sees a calendar bound to a public view, with the view's records only                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-021        | A signed-out visitor sees a gallery bound to a public view, one card per record it returns                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-022        | A signed-out visitor sees a list bound to a public view, one item per record it returns                                                                                                                                                                                                                | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-023        | A signed-out visitor sees a chart bound to a public view, plotting only the view's records                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-024        | A signed-out visitor sees a KPI bound to a public view, totalling only the view's records                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-REGRESSION | One view feeds a grid, a board, a calendar, a gallery, a list, a chart and a KPI, and the table feeds the same components unnarrowed                                                                                                                                                                   | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-025        | A list bound to a grouped view draws a header per group with its count, in the view's group order, the records with no value in one last group under a neutral heading, and each group's records in the view's sort                                                                                    | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-026        | A list bound to a view whose grouping is collapsed shows only the headers and their counts until the reader opens a group from its header, and closes it again from the same header                                                                                                                    | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-027        | A gallery bound to a grouped view draws its cards under a header per group, with its count, in the view's group order                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-028        | A signed-out visitor sees a gallery bound to a grouped public view over a table whose row rule keeps published rows, drawing only the published rows, under a header per group with its count                                                                                                          | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-029        | A list bound to a public view is drawn by the server: a visitor whose browser runs no script reads the view's items, in its order, and the page carries no value of a field the view leaves out                                                                                                        | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-030        | A list bound to a view the visitor may not read serves her no item, while a member who may read it gets the view’s items drawn by the server                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-031        | A paged list bound to a view keeps its Load more control, and counts every record the view returns, from the moment it shows the page the server drew, before its own read answers                                                                                                                     | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-032        | A list inside a container, or inside wrappers nested deeper, is drawn by the server as the same list is at the top of the page, and only for a reader its binding admits                                                                                                                               | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-033        | A page requested with a user's API key and no cookie, which the page serves to the key's owner, draws a view-bound list for her as it draws it for her signed-in browser, and nothing for a client holding no key                                                                                      | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-034        | A component bound to a view written as a query is refused, naming the view and saying to bind the table or a described view instead                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-035        | A list bound to a public view and drawn from its row template shows a visitor, and a member who reads the whole table, the view's rows in its order and never a row the view leaves out                                                                                                                | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-036        | A list reading one record through a public view, by a row or an item template, draws the record its address names, and a record the view leaves out answers as missing, for a visitor and a member alike                                                                                               | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-037        | A filter channel narrows a view-bound list drawn from its row template within the view's rows, and never adds a row the view leaves out, for a member who reads the whole table                                                                                                                        | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-038        | A row template naming a field the view leaves out prints nothing of it, even for a member who reads that field on the table                                                                                                                                                                            | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-039        | In an app with no sign-in, a view-bound list drawn from its row template and narrowed by a filter channel shows only the view's rows                                                                                                                                                                   | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-040        | A page reading its record through a public view loads, shows a visitor the record its address names with the view's fields only, and answers 404 for a record the view leaves out, to a member too                                                                                                     | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-041        | A page reading its record through a view only members may read answers 404 to a visitor and draws the record for a member                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-042        | A page binding that names a view its table does not declare, or repeats the view's filter, is refused, naming the view                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-043        | A signed-out visitor sees a tree bound to a public view, nesting only the records the view keeps                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-044        | A page whose own binding addresses its record through a view by a field the view leaves out is refused at load, naming the view and the field, and saying to add the field to the view                                                                                                                 | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-045        | A component in `mode: single` addressing its record through a view by a field the view leaves out is refused by `sovrium validate` and at start, naming the view and the field and asking for the field to be added to the view, as a page's own binding is; with the view serving the field it starts | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-046        | A visitor opens a record by its slug through a public view that serves the slug, on a page and in a list reading one record, and a slug the view leaves out, or one no record holds, answers 404                                                                                                       | ✅     |

**A public view's grant reaches every component (`-019`..`-024`).** A view declared `permissions: { public: true }` lets a signed-out visitor read its rows and fields whatever the table's own `read` says. The grant belongs to the view, so it applies to every data component bound to it — grid, board, calendar, gallery, list, chart and KPI alike (DEC-303).

**A list and a gallery draw the view's grouping (`-025`..`-027`).** A course lists its lessons under their sections. Grouping belongs to the view, so it takes no component key: a `list` or `gallery` bound through `dataSource.view` draws the view's `groupBy` — its `field`, its `direction`, its `collapsed` and its `thenBy` levels — as group headers carrying the group's value and its record count. Groups follow the view's own order; the records whose grouping field is empty come last, under a neutral heading. A header is the control that opens and closes its group (`aria-expanded`), and a `collapsed` grouping starts closed. Bound directly to the table, a list or a gallery stays ungrouped. A public view over a table with a row rule — a catalogue whose rows are readable once `status` is `published` — is read through that rule, so a visitor's grouped gallery shows only the rows the rule keeps and each group counts only those (`-028`, DEC-1060). The group markup follows the grid's: each header carries `data-group-header` and `data-group` (the value, empty for the last group) and a `data-group-count`.

**A drawn list counts what its read will count, wherever it sits (`-031`, `-032`).** The server draws a list's first page so a reader, a crawler or a browser with no script reads it before the island mounts. The drawn page carries the total the view's records route answers the reader, as a table-bound list's does. A list is drawn at any depth of layout wrappers, through the same gate as at the top of the page, so a visitor reads nothing a view refuses her (DEC-1315).

**A view is the boundary of every road a page reads it by (`-035`..`-043`).** A page reads a view in more ways than an island fetching its records route: a list drawn on the server from a `children` row template, a list in `mode: single`, a list narrowed by a filter channel, a page's own `dataSource`, and a tree. Whichever road, the view decides what reaches the reader. Its grant decides who reads it, so a public view serves a visitor the table refuses. Its filter decides which rows exist, so a row it leaves out is never drawn, even for a reader the table itself admits, and a channel's conditions narrow the view's rows without replacing its filter. Its fields decide what prints, so a field it leaves out prints nothing. A record read through a view in `mode: single` that the view leaves out answers as a missing record, the page's 404, as a single record bound to the table does (DEC-1691). A page's own `dataSource` may name a view; the refusals of a component binding apply to it too.

**A view also decides the address a record is opened by (`-044`..`-046`).** A single binding addressed by a field (`param: slug`) matches that field through the view, so a view that serves the slug lets a visitor open a record by it, even when the table keeps the slug from her. A view that leaves the field out can never match an address: a page's own binding that does so is refused at load, and so is a component that does so (DEC-1691 Amendment 1, DEC-1814). A reader the view's grant refuses, on a component in `mode: single`, is drawn the page without that component, whatever record the address names, as on the table; only a page's own binding answers 404 for her.

```yaml
tables:
  - name: lessons
    fields:
      - { name: title, type: single-line-text }
      - { name: section, type: single-line-text }
      - { name: position, type: integer }
    views:
      - id: by_section
        name: By section
        sorts: [{ field: position, direction: asc }]
        groupBy: { field: section, direction: asc }
pages:
  - name: course
    path: /course
    components:
      - type: list
        dataSource: { table: lessons, view: by_section }
        listDisplay: { itemTemplate: { title: $record.title } }
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/data-source.ts` — `dataSource.view` on the shared `DataSourceSchema`; grouping on `ViewGroupBySchema` (`src/domain/models/app/tables/views/group-by.ts`, with `thenBy` and `collapsed`); removed-key messages in `src/domain/models/app/pages/components/component-types/data/table/removed-keys.ts`.
- **Load-time checks**: `src/domain/models/app/pages/data-source-view-validation.ts` admits a view on the components that read a table, refuses it on `form` and beside `system`, and refuses `filter` / `sort` / `fields` beside `view`, naming the view.
- **Islands**: grid, kanban, calendar, gallery, list, chart and KPI read `/api/tables/:t/views/:v/records` when bound to a view.

### E2E spec ID → file mapping

| Spec ID range                                                  | Spec file                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------ |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-001 .. -046 + -REGRESSION | `specs/pages/data-components/data-binding/view-or-table-binding.spec.ts` |

---

## US-PAGES-DATA-COMPONENTS-DATA-BINDING-FIELDS-A-VIEW-NAMES: Fields a view names

**As a** developer,
**I want to** have every component that reads a table through a view built from the fields that view lists, each under its own rule,
**so that** the page I draw for a reader speaks of the fields she is served and of no other, without my writing it once per reader.

**Status**: `[x]` Complete

### Overview

The binding itself (which rows, in which order, under which grant) is the story above; this one says which fields a bound component names. Its criteria continue that story's ids (`APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-047` to `-051`).

**A component names to its reader only the fields she may read, whichever way the table was opened to her (`-047`..`-051`).** A view with its own `permissions.read` opens some rows of a table to people the table itself refuses. The records such a reader gets, and what the page says of their fields, follow one answer: the columns of a grid, their types and choices, the labels a board or a list prints, the dates a calendar knows. The rule is one, whatever opened the rows: a component names a field when the reader may read it, and a reader the page can say nothing about is named none. A part that depends on a field its reader may not read (a ratio counted on it, a row button shown by it) is not drawn, whether she reads the table or one of its views: a condition and what it conditions are one statement. A view's name is its own, even when a field has the same one. An admin gets every component whole, and a visitor on a public view gets the fields that view serves her.

**What a view lets a reader see, a component is built from (`-050`, `-051`).** A view that lists its fields says two things at once: which fields it serves, and that it serves no other. For a reader it lets in, the fields a component works with are therefore the view's own list, each under its own rule, on every component type and wherever the component sits on the page. A column, a colour, a total, a swimlane, a card line, a condition or a point on a map whose field the view leaves out is not part of what she is served, and what stays is drawn as if its author had written nothing else. A component that cannot be drawn without such a field is withheld as it is on a table closed to her: a map that places by it, a tree, a calendar or a chart leaves the page, and a figure that sums it keeps its card and label without the figure. An admin, and anyone who reads the table itself, is served the parts the author wrote, through every view that admits her. A view that does not admit her answers her none of its records, and a component bound to it follows: a grid is an empty frame that names no column, and any other component leaves the page.

```yaml
tables:
  - name: contributors
    fields:
      - { name: full_name, type: single-line-text }
      - { name: squad, type: single-line-text }
      - { name: short_bio, type: single-line-text }
    permissions:
      read: [admin]
    views:
      - id: badges
        name: Badges
        fields: [full_name, squad]
        permissions: { read: [member] }
pages:
  - name: badges
    path: /badges
    components:
      - type: table
        dataSource: { table: contributors, view: badges }
        columns: [{ field: full_name }, { field: short_bio }]
```

A member opening `/badges` is served a grid with one column, `full_name`; an admin is served both.

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                                                                                                                                                                                                                                        | Status |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-047              | A grid bound to a view that has its own read grant names and describes, to a reader the table refuses, only the fields she may read, and none when the view lists only fields she may not read; an admin on the same page gets every field the view serves                                                                       | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-048              | A board, a list or a calendar bound to such a view carries, for its reader, the choice labels and the dates of the fields she may read and of no other                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-049              | A component bound to such a view whose configuration names a field its reader may not read (a column, a card line, a searched field, a step that writes it, a colour, a condition) reaches her without that part and with all the rest, the related field a column prints included; an admin gets it whole                       | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-050              | Whoever a view lets in receives a component built from the fields that view lists, each under its own rule; a field it leaves out is named to her by no component, whether or not it has a rule, and a view that does not admit her names none of its fields to her; an admin keeps every part                                   | ✅     |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-051              | In a drawer bound to a record, at any place of the page, and in the rows of a list, a component read through a view is made of the fields that view lists, as at the top of a page: a chart or a map standing on another field leaves the page. A step keeps the question asked before it runs, less the value she is not served | ✅     |
| APP-PAGES-DATA-BINDING-FIELDS-A-VIEW-NAMES-REGRESSION | A member, a visitor and an admin are each served components made of the fields they may read through a view                                                                                                                                                                                                                      | ✅     |

### Implementation References

- **Which fields she may read, and what the view lists**: `src/presentation/render/resolve/caller-table-stamp.ts`, `src/presentation/render/resolve/table-answers.ts`
- **One question per part**: `src/presentation/render/resolve/reader-field-judge.ts`, applied by `src/presentation/render/resolve/parts-for-reader.ts`
- **What an island receives**: `src/presentation/render/props/island-props-reader-scope.ts`, `src/presentation/render/page/page-payload-for-reader.ts`

### E2E spec ID → file mapping

| Spec ID range                                                                                            | Spec file                                                              |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-047 .. -051 + APP-PAGES-DATA-BINDING-FIELDS-A-VIEW-NAMES-REGRESSION | `specs/pages/data-components/data-binding/fields-a-view-names.spec.ts` |

---

## Coverage Summary

| User Story                                                    | Title                                          | Spec Count | Status |
| ------------------------------------------------------------- | ---------------------------------------------- | ---------- | ------ |
| US-PAGES-DATA-001                                             | Table Data Source Binding                      | 8          | ✅     |
| US-PAGES-DATA-002                                             | Filter & Sort                                  | 26         | ✅     |
| US-PAGES-DATA-003                                             | Pagination                                     | 16         | ✅     |
| US-PAGES-DATA-004                                             | Single Record Detail View                      | 27         | ✅     |
| US-PAGES-DATA-005                                             | Search Mode                                    | 9          | ✅     |
| US-PAGES-DATA-006                                             | Permission-Based Display                       | 19         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-SOURCE           | System read-endpoint data source               | 10         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL           | System single-record detail binding            | 5          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-007                     | System source catalog                          | 7          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-008                     | Cross-component shared filter / period binding | 29         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-LOAD-MORE        | Cursor-driven "load more" for system sources   | 5          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-ROUTE-PARAM      | System source route param                      | 4          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-ROUTE-PARAM       | Table route param                              | 6          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-ROUTE-PARAM-BEYOND-ROWS | Route param beyond rows sources                | 16         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-WINDOW         | Relative window                                | 7          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-TABLE-BOUND-LIST        | Table bound list                               | 35         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-VIEW-OR-TABLE           | View or table binding                          | 46         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-BINDING-FIELDS-A-VIEW-NAMES     | Fields a view names                            | 5          | ✅     |
| **Total**                                                     |                                                | **280**    |        |
