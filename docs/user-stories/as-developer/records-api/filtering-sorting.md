# Filtering, Sorting & Pagination

> **Feature Area**: Records API - Query Features
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: `GET /api/tables/:tableId/records`, `GET /api/tables/:tableId/records/:recordId` (`expand`), `GET /api/tables/:tableId/aggregate`
> **E2E Specs**: `specs/records-api/filtering-sorting.spec.ts`

---

## Overview

Sovrium provides comprehensive query capabilities for records including filtering, sorting, pagination, field selection, grouping, and aggregations. All query features respect field-level permissions and can be combined with views.

---

## US-RECORDS-API-FILTERING-SORTING-LISTING: Listing, Sorting and Field Selection

**As a** developer listing records through `GET /api/tables/:id/records`,
**I want to** get back the rows that are actually live, in the order I asked for, in the window I asked for, carrying only the columns I asked for,
**so that** a plain list request is a dependable read of the table rather than something I have to re-sort and re-trim on the client.

This story owns the shape of the result set a plain LIST request returns. Two siblings own the rest
of the query surface:
[US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING](#us-records-api-filtering-sorting-views-grouping-views-grouping-aggregation-and-filter-safety)
for the parameters that reshape or restrict the set server-side (`view`, `groupBy`, `aggregate`,
`filter`), and
[US-RECORDS-API-FILTERING-SORTING-SEARCH](#us-records-api-filtering-sorting-search-server-side-paging-and-search)
for `page`, `q`, and what a search term means.

### API Request

```
GET /api/tables/1/records?limit=10&offset=0
GET /api/tables/1/records?sort=priority:desc,name:asc
GET /api/tables/1/records?fields=id,name,status
GET /api/tables/1/records?view=2
GET /api/tables/1/records?groupBy=status
GET /api/tables/1/records?aggregate=sum:amount,count:id,avg:quantity
```

### Configuration

```yaml
tables:
  - id: 1
    name: tasks
    views:
      - id: 2
        name: Active Tasks
        filters:
          and:
            - field: status
              operator: in
              value: [todo, in_progress]
        sorts:
          - field: priority
            direction: desc
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                    | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-LIST-001                    | Returns 200 OK with paginated records array                                                                                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-LIST-002                    | Returns 404 Not Found for a non-existent table                                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-003                    | Returns 200 listing only the active (non-soft-deleted) records                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-004                    | Returns 200 with records in descending priority order                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-005                    | Returns 200 with records containing only the selected fields                                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-LIST-006                    | Returns 200 with the requested page (limit + offset) and correct pagination metadata                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-LIST-009                    | Sorts by single field ascending                                                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-010                    | Sorts by single field descending                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-LIST-011                    | Supports multiple sort fields (primary, secondary)                                                                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-LIST-012                    | Returns the `404` a hidden field gets for a sort on a field the table does not have (never `400`, which would tell the two apart)                                                                                                            | ✅     |
| API-TABLES-RECORDS-LIST-013                    | Returns only specified fields in response                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-014                    | Always includes id field regardless of selection                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-LIST-015                    | Omits a `?fields` name the table does not have, as it omits a field the caller may not read (never `400`, which would tell the two apart)                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-016                    | Excludes fields user lacks read permission for                                                                                                                                                                                               | ✅     |
| APP-RECORDS-LIST-COUNT-SQLITE-001              | Paginated list endpoint returns a JSON-numeric `pagination.total` under the SQLite engine (locks dialect-aware `COUNT(*)` in `dynamic-record-repository-live.ts:65`, no `::int` cast leakage)                                                | ✅     |
| API-TABLES-RECORDS-LIST-043                    | `limit` and `offset` are applied in SQL: page 2 shares no row with page 1 and is contiguous with it, on SQLite and PostgreSQL alike                                                                                                          | ✅     |
| API-TABLES-RECORDS-LIST-044                    | `pagination.total` still reports the FILTERED count when `q` is supplied, once paging is pushed into SQL                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-045                    | A `groupBy` request still groups the WHOLE result set, not the requested page                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-LIST-046                    | `?fields=` returns `createdBy`/`updatedBy` in the envelope instead of dropping authorship metadata                                                                                                                                           | ✅     |
| API-TABLES-RECORDS-LIST-047                    | `?fields=id,createdAt` returns 200 with both keys, not 400; an unknown name beside them selects nothing                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-LIST-048                    | `?fields=name` on a table carrying a many-to-many column omits that column from every record                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-LIST-049                    | A `many-to-many` field named in `?fields=` returns its links and does not error                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-053                    | A list request with no `sort` is ordered by `id` ascending, and keeps that order after a row is rewritten                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-054                    | Paging an unsorted list partitions the rows on both dialects: no record is read twice and none is skipped                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-055                    | A relationship label under `_display` is left out for a caller who may not read the related column it comes from, and kept for one who may                                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-056                    | `?labels=<field>:<relatedField>` adds a label the table did not declare, keeps the stored key, and drops a pair it cannot honour without failing the request                                                                                 | ✅     |
| API-TABLES-RECORDS-LIST-057                    | A records list answers 200 with an `ETag`, `Cache-Control: private, no-cache` and `Vary: Cookie, Authorization`, and two identical reads by the same caller carry the same `ETag`                                                            | ✅     |
| API-TABLES-RECORDS-LIST-058                    | A records list sent with its current `ETag` in `If-None-Match` answers 304 with an empty body, while a different `ETag` answers 200 with the records                                                                                         | ✅     |
| API-TABLES-RECORDS-LIST-059                    | After a record is updated, the `ETag` read before the update answers 200 with the new value and a new `ETag`, never 304                                                                                                                      | ✅     |
| API-TABLES-RECORDS-LIST-060                    | Callers whose field permissions differ get different `ETag`s, and a member replaying an admin's `ETag` answers 200 without the restricted field, never 304                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-091                    | A relationship label is not drawn from a linked record in the trash, with or without `includeDeleted`: the cell shows its stored key, as for a key whose record does not exist, while a live linked record keeps its label, on both dialects | ✅     |
| API-TABLES-RECORDS-LIST-CONDITIONAL-REGRESSION | A caller reads a list, revalidates it for free, sees it change after an update, and never reuses another role's `ETag`                                                                                                                       | [ ]    |
| API-TABLES-RECORDS-LIST-LABELS-REGRESSION      | A reader gets relationship labels they may read, asked for or declared, and never one they may not                                                                                                                                           | [ ]    |
| API-TABLES-RECORDS-LIST-065                    | A record with no value in the sorted field comes last, ascending and descending, for a number, a text and a date, on both engines                                                                                                            | ✅     |
| API-TABLES-RECORDS-LIST-075                    | A caller sorts by a field they hold a read grant on: a member by a currency, a viewer by a field the viewer default would hide                                                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-083                    | A text sort follows the alphabet whatever the capitals, ascending and descending, on both engines: "atelier nord" before "Brasserie Martin", "La Grange Sonore" before "LE COMPTOIR TILLEUL"                                                 | ✅     |
| API-TABLES-RECORDS-LIST-084                    | A condition on a many-to-many field by a linked record's id answers the rows linked to that record, with `equals` and with `in`, on both engines                                                                                             | ✅     |
| API-TABLES-RECORDS-LIST-085                    | A `contains` condition on a many-to-many field matches the rows linked to a record whose display value holds the text, on both engines                                                                                                       | ✅     |
| API-TABLES-RECORDS-LIST-086                    | A `notEquals` condition on a many-to-many field leaves out the rows linked to that record, on both engines                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-118                    | A `notIn` condition on a many-to-many field leaves out the rows linked to one of the records listed, as `notEquals` does for one record; both keep a row linked to nothing, on both engines                                                  | ✅     |
| API-TABLES-RECORDS-LIST-REGRESSION-2           | A team sorts its triage board and the unassigned work always sits at the bottom, on either engine                                                                                                                                            | [ ]    |

### Where an empty value sorts (LIST-065)

An empty value sorts last on both engines, in both directions, for every field type.

### A text sort ignores capitals (LIST-083)

A sort on a text field compares the values with their capitals folded, so the list reads in the
order of the alphabet, on both engines and in both directions. An empty value still sorts last
(LIST-065). Letters carrying an accent are outside this guarantee.

### Relationship labels (LIST-055, LIST-056)

A relationship column stores the related row's key. When the field declares a
`displayField`, the list adds the human label beside the key under `_display`
(`records[]._display.<field>`); the key in `fields` is never replaced, so
filters, sorting and editors keep working on what is stored.

- **A label obeys the related column's read permission** (`-055`). It is read
  from the related table, so a column that table reserves for some roles is not
  served to others as a label.
- **A caller may ask for a label the table did not declare** (`-056`), with
  `?labels=<field>:<relatedField>[,…]` — this is how a grid column naming its
  own `displayField` reaches the server. The same permission rule applies. A
  pair naming a field that is not a relationship, or a column the related table
  lacks, is dropped and the request still succeeds: a typo costs the label, not
  the page.
- **A label is the related value as the reader would read it** (DEC-1772). A
  field a mask rule hides from the reader gives no label (see
  `API-SECURITY-DATA-LOSS-PREVENTION-031`), and a linked record in the trash
  gives none either (`-091`), whatever `includeDeleted` says: the cell shows its
  stored key, as for a record that does not exist.

### SQL pushdown and projection (DEC-110)

Pagination and field selection run in SQL: `limit`/`offset` are a bound `LIMIT`/`OFFSET` clause, and
`fields` is a projected select list that falls back to `SELECT *` when absent. SQLite rejects a bare
`OFFSET`, so the clause emits the `LIMIT -1 OFFSET n` sentinel.

The projection always includes `id`, `created_at` and `updated_at`; `created_by`, `updated_by`,
`deleted_by` and `deleted_at` when the relation has them; and every field named in `?groupBy=`. The
candidates are resolved against the relation's **live catalog** (`information_schema.columns` on
PostgreSQL, `pragma_table_info` on SQLite), which answers for views too, so a `lookup` / `rollup` /
`count` column resolves exactly as a stored one does, and a table that declares its own non-`id`
primary key is read correctly.

Fields with no column on the read relation (`many-to-many`, `one-to-many`, `button`) are left out of
the projection; `LIST-049` pins that a many-to-many name still resolves to its links.

`LIST-016`: an unreadable but declared field in `?fields=` returns 200 with the field absent, never a
4xx.

### Conditional reads: `ETag` and `304` (LIST-057 .. LIST-060)

Every page load in a Sovrium app starts with an empty client cache, because pages are rendered on the
server and a navigation is a full reload. A grid, a chart or a KPI tile therefore re-reads its records
on every visit, and without validators the whole body travels every time.

A records list therefore carries an `ETag` computed over the response body **after** every
filter the caller is subject to: table permission, row guard, field permission, `fields`, sort and
paging. The browser stores the response in its own private cache and revalidates it with
`If-None-Match` on the next read; an unchanged answer is a `304` with no body. No client code is
involved: `fetch` hands the island the stored body with a status of 200.

The headers are chosen for a response that depends on who is asking:

- `Cache-Control: private, no-cache`. `private` keeps it out of every shared cache (a proxy, a CDN).
  `no-cache` means the browser always asks before reusing it, so a read that follows a write never
  returns the old rows. There is no `max-age`.
- `Vary: Cookie, Authorization`, so a browser whose session changes never reuses the previous
  person's answer.
- The tag is a hash of the bytes the caller would receive. Two callers who see different fields get
  different tags (`LIST-060`), and a tag can never unlock a body the caller is not allowed to read,
  because the permission checks run before it is compared.

The server still runs the query on a revalidation: what a `304` saves is the body on the wire and
its parsing in the browser. That is a gain on both speed and footprint, and it needs no option.

### Implementation References

- Spec file: [`specs/records-api/filtering-sorting/listing-sorting-and-field-selection.spec.ts`](../../../../specs/records-api/filtering-sorting/listing-sorting-and-field-selection.spec.ts)

---

## US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING: Views, Grouping, Aggregation and Filter Safety

**As a** developer narrowing or summarizing a table through query parameters,
**I want to** apply a saved `view`, group by a field, request aggregates, and filter by value — and have every value I supply bound rather than interpreted,
**so that** I can answer a question about the whole table in one request without opening an injection hole.

These four parameters share a property that separates them from the plain listing contract in
[US-RECORDS-API-FILTERING-SORTING-LISTING](#us-records-api-filtering-sorting-listing-listing-sorting-and-field-selection):
each one reshapes or restricts the result set **server-side**, so a defect here is invisible in the
response envelope and only shows up as rows that should not be there — or should be, and are not.

`APP-RECORDS-AGGREGATE-SUM-SQLITE-001` is the dialect guard: aggregate results must come back
JSON-numeric under SQLite too, so a Postgres-only `::float` cast cannot leak into the shared query
builder.

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                                                                                                                                                                                                      | Status |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-LIST-007                       | Returns 200 with records filtered by a view                                                                                                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-008                       | Returns 200 with records grouped by status                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-017                       | Applies view filter to query                                                                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-018                       | Applies view sort configuration                                                                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-LIST-019                       | Returns 404 for non-existent view                                                                                                                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-076                       | A list read through a view its caller may not open is answered as a list read through a view that does not exist, and a view without a grant still serves the table’s readers                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-LIST-020                       | Combines view filter with additional query filters                                                                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-LIST-021                       | Returns records grouped by specified field                                                                                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-022                       | Includes group metadata (name, count)                                                                                                                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-LIST-023                       | Returns the `404` a hidden field gets for a `groupBy` on a field the table does not have (never `400`, which would tell the two apart)                                                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-LIST-024                       | Returns aggregation results (sum, count, avg, min, max)                                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-025                       | Combines aggregations with groupBy                                                                                                                                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-LIST-026                       | `equals` filter value with SQL metacharacters (`'`/`;`/`--`) is bound as a parameter: matched by value, injected `DROP TABLE` does not execute                                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-LIST-027                       | `contains` filter value with a quote/boolean-injection payload is bound: substring-matched by value, not interpreted as SQL                                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-061                       | A checkbox column filtered as `field:false` or `field:true` answers the rows it holds, as `field:0` and `field:1` do, on both engines                                                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-LIST-BOOLEAN-FILTER-REGRESSION | A script lists the open tasks as `done:false`                                                                                                                                                                                                                                                                  | [ ]    |
| API-TABLES-RECORDS-LIST-077                       | A JSON `?filter` comparing a checkbox with `1`, `0`, `true`, `"true"` or `"f"` answers the ticked or the unticked records on both engines, never a `500` or an empty list                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-LIST-087                       | A `?filter` value its number column cannot hold, or a text operator such as `contains` on a number, is refused with `400` `BAD_REQUEST` naming the field, on both engines, never a `500`, database text or rows nobody asked for; a well-typed value still filters                                             | ✅     |
| API-TABLES-RECORDS-LIST-088                       | An `equals` or `contains` `?filter` on a relationship whose `displayField` is a date, a number or a translatable text, or which has no `displayField`, answers `200` with the same records on SQLite and PostgreSQL, for an anonymous caller too, never a `500` or database text; a text display field filters | ✅     |
| API-TABLES-RECORDS-LIST-CHECKBOX-REGRESSION       | A script lists the done and the open tasks with a JSON filter written with numbers and words, on either engine                                                                                                                                                                                                 | [ ]    |
| API-TABLES-RECORDS-LIST-062                       | `min` and `max` over a date field and a date lookup answer the earliest and the latest date, as the dates the records carry, on both engines                                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-063                       | `min` or `max` naming a text field (or a text lookup) is refused with `400`, naming the field and saying `min` and `max` take numbers or dates; a name the table does not have, or no column name at all, is refused with the `404` a hidden field gets, never answered with nothing or a `500`                | ✅     |
| API-TABLES-RECORDS-LIST-064                       | `min`, `max`, `sum` and `avg` over no values (a column no row fills, such as `deleted_at` on the live list, or a filter that finds no row) answer `null`, beside the fields that have one, never `0`, on both engines                                                                                          | ✅     |
| API-TABLES-RECORDS-LIST-MIN-MAX-REGRESSION        | A delivery plan asks for its earliest and latest dates, and a text field is refused                                                                                                                                                                                                                            | [ ]    |
| API-TABLES-RECORDS-LIST-MIN-MAX-REGRESSION-2      | A delivery plan with nothing in the trash reads its latest deletion as null                                                                                                                                                                                                                                    | [ ]    |
| API-TABLES-RECORDS-LIST-074                       | `sum` or `avg` naming a text field (or a text lookup) is refused with `400`, naming the field and saying `sum` and `avg` take numbers, on both engines, never answered with `0` or a `500`                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-MIN-MAX-REGRESSION-3      | A delivery plan asks for the total of its titles and is told `sum` takes numbers                                                                                                                                                                                                                               | [ ]    |
| API-TABLES-RECORDS-LIST-066                       | A `?filter` condition with `notIn` and a list answers the records whose value is none of the listed values, leaves out a record with no value, and over an empty list leaves out no record that has a value, on both engines                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-NOT-IN-REGRESSION         | A script lists the open deals as `notIn` the closed stages, and a misspelt operator is refused                                                                                                                                                                                                                 | [ ]    |
| API-TABLES-RECORDS-LIST-067                       | A `?filter` condition naming an operator the records API does not have is refused with `400`, naming the operator and listing the supported ones, never answered with `500`                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-068                       | A `?filter` whose top level is an `or` is refused with `400`, naming the flat `and` list the API takes, never read as no filter and answered with every row                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-069                       | A `?filter` that is a flat object, a lone condition or a bare array (anything but the `and` list) is refused with `400` naming the `and` list the API takes, on the live listing and in the trash, never answered with every row                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-070                       | A `?filter` condition using `isTrue` or `isFalse` on a field that holds no boolean is refused with `400` naming the field and saying the operator takes a checkbox or a boolean formula, on the live listing and in the trash, on both engines; a `formula` field whose result is boolean is accepted          | ✅     |
| API-TABLES-RECORDS-LIST-FILTER-SHAPE-REGRESSION   | A script that sends a flat object or `isTrue` on a text column is told what the API takes, and a boolean formula still filters                                                                                                                                                                                 | [ ]    |
| API-TABLES-RECORDS-LIST-071                       | A filter on a field the caller may not read and a filter on a field the table does not have get the same `404`, on both engines                                                                                                                                                                                | ✅     |
| API-TABLES-RECORDS-LIST-072                       | `isTrue` and `isFalse` filter a lookup of a checkbox as they filter the checkbox, on both engines                                                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-073                       | A `?sort` on a field the caller may not read, or on one the table does not have, gets the same `404` as a filter on it, never an order by the hidden value, on both engines                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-FILTER-SHAPE-REGRESSION-2 | A member cannot tell a hidden field from a missing one, and a trip list filters on its claim being paid                                                                                                                                                                                                        | [ ]    |
| API-TABLES-RECORDS-LIST-078                       | A text filter on a link matches only live linked records: a linked record moved to the trash no longer matches by its name                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-079                       | A member text filter on a link matches by name the linked records her row rule on the linked table admits, and never one it hides                                                                                                                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-080                       | A member text filter on a link through a display field she may not read matches nothing by name, and the stored id still matches                                                                                                                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-089                       | A grouping limited with `groupLimit` answers its first groups in the order a list sorts the field, capitals ignored, the same groups on SQLite and PostgreSQL, and `groupTotal` the number of distinct values                                                                                                  | ✅     |
| API-TABLES-RECORDS-LIST-090                       | A records read through a view does not take `groupLimit`: any value of it is ignored as a parameter the read does not declare, and the view answers its rows                                                                                                                                                   | ⏳     |
| API-TABLES-RECORDS-LIST-117                       | On both engines, a `?filter` on a multi-select or a `user` field holding several people compares the values it holds: `equals` and `in` answer the records holding one of them, `notEquals` and `notIn` the records holding others only, and a record holding none is in neither                               | ✅     |
| APP-RECORDS-AGGREGATE-SUM-SQLITE-001              | Aggregate `sum` / `avg` / `count` / `min` / `max` on a numeric field return JSON-numeric values under the SQLite engine (locks dialect-aware `AVG(...)` / `SUM(...)` in `dynamic-record-repository-live.ts:78-79`, no `::float` cast leakage)                                                                  | ✅     |

> SQL-injection safety (OWASP A03) is enforced by `generateSqlConditionFragment`
> (`src/infrastructure/database/table-queries/filter-operators.ts`), which binds
> every runtime record-filter value as a Drizzle query parameter. See
> `docs/architecture/patterns/pre-launch-security-checklist.md`, check 3.

### `true` and `false` in the shorthand (`API-TABLES-RECORDS-LIST-061`)

`?filter=field:value` compares the column with the text after the colon. On a checkbox column the shorthand reads `true`/`false` (and `1`/`0`) as the boolean they name, on both engines.

### A number or a word in a JSON filter on a checkbox (`API-TABLES-RECORDS-LIST-077`)

The JSON `?filter` reads its value through the field, as the shorthand does (`-061`) and as page filters do (DEC-471): on a checkbox, `true`, `1`, `"true"`, `"1"` and `"t"` mean ticked, `false`, `0`, `"false"`, `"0"` and `"f"` unticked, on both engines. Pointer: `parseFilterInput` in `src/presentation/api/tables/list-records-filter.ts`; the one reading is `fieldLiteralOf` in `src/domain/models/app/tables/condition-operators.ts`.

### A field that holds several values (`API-TABLES-RECORDS-LIST-117`, `-118`)

A comparison reads the values a multi-select or a multi-person `user` field holds, by the rule a view follows ([Views](../tables/views.md), « Comparing a field that holds several values »): at least one of them for `equals` and `in`, none of them for `notEquals` and `notIn`, and an empty field in neither. A many-to-many field keeps its one difference in a filter the reader sends: `notEquals` and `notIn` also answer the rows linked to nothing, because a link to a record the reader may not read counts as no link, and the answer says nothing about it (DEC-2032).

### A value its column cannot hold (`API-TABLES-RECORDS-LIST-087`)

The API refuses a condition whose value its column cannot hold (`{"field":"amount","operator":"greaterThan","value":"abc"}` on a number field, or `contains` on a number) with `400` naming the field, under the `BAD_REQUEST` code its other filter refusals answer with, through the shared error envelope, before any query runs, on both engines. The same value reaching a server-drawn page list matches no record instead (`APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-037`). Pointer: `parseFilterParameter` in `src/presentation/api/tables/filter-parser.ts`.

### What `min` and `max` take (`API-TABLES-RECORDS-LIST-062`, `-063`)

`min` and `max` take numbers and dates: a `date` or `date-time` — a field or a lookup of one — is compared in time order and answered as the ISO string the records API reads that field as (`2026-10-02` for a date). Any other field is refused with `400`, naming it: « `min` and `max` take numbers or dates; `<field>` is neither ». A lookup through a to-many link joins its values into one text, so it is text here too; a `rollup` is the way to aggregate across linked records.

A name that is neither a declared field nor a system column (`id`, `created_at`, …) is refused with the `404` a field the caller may not read gets, as `sort` refuses one (LIST-063).

`min` and `max` over no values answer `null` (LIST-064, DEC-228 point 4), keyed beside the fields that have a value (`{ "deleted_at": null, "due_date": "2026-11-20" }`).

### What `?filter` takes, and what `isTrue` takes (`API-TABLES-RECORDS-LIST-069`, `-070`)

The JSON `?filter` is an `and` list at its top level. Every other top-level shape is refused with the same message (DEC-253): a flat object (`{"stage":"Won"}`), one bare condition, a bare array of conditions, and a top-level `or` (LIST-068), on the live listing and in the trash.

`isTrue` and `isFalse` compare with a boolean. On any other column they are refused with `400`, naming the field and saying the operator takes a checkbox or a boolean formula; a `formula` field whose `resultType` is `boolean` is accepted.

### The first groups of a grouping (`API-TABLES-RECORDS-LIST-089`, `-090`)

`groupLimit` (1 to 500, beside `groupBy`) answers only the first groups of the first level, and `groupTotal` how many there are, counted in the same statement; a deeper level keeps only the groups inside them. The first groups are taken in the order a list sorts the field: a text field with its capitals ignored, two values that differ only by their capitals in the order of their characters, so SQLite and PostgreSQL answer the same groups whatever the database's collation. A read through a view does not take `groupLimit` (a view groups by its own declaration): the parameter is ignored there, as any parameter that read does not declare. Decision: DEC-1761 A2.

### A text filter on a link matches the linked records a reader may read (`API-TABLES-RECORDS-LIST-078` … `-080`)

A text condition on a many-to-one relationship (`contains`, `startsWith`, `endsWith`, `equals`) is read against the linked record's display field. A record in the trash is not one a reader reads, so it does not match by its name, in part or in full; a live project does. Pointer: `relatedTextFragment` (`src/infrastructure/database/table-queries/related-text-fragment.ts`), whose subquery over the related table keeps only live rows, as the lookup read masks do (`lookup-read-mask.ts`).

A reader matches by name only the linked records she may read, and the rule that decides it is the linked table's. The linked table's read rule is applied inside the name match (DEC-583): a member matches by name the projects her rule shows her, and never one it hides, by a part of the name or in full (`-079`). A reader who may not read the display field matches nothing by name (`-080`). `equals` keeps its stored-id meaning in every case. Pointers: the rewrite marks the condition as ruled rather than unreadable (`src/domain/models/app/tables/related-text-filter-service.ts`), and the compiled rule is passed into `relatedTextFragment`'s subquery.

### Implementation References

- Spec file: [`specs/records-api/filtering-sorting/views-grouping-aggregation-and-filter-safety.spec.ts`](../../../../specs/records-api/filtering-sorting/views-grouping-aggregation-and-filter-safety.spec.ts)
- **Min and max** (LIST-062, -063, -064): `validateAggregateParam` (`src/presentation/api/tables/field-permission-validation.ts`) refuses a field that is neither a number nor a date; `src/infrastructure/database/table-queries/query-helpers/aggregation-helpers.ts` reads the value. The wire contract (`src/domain/models/api/tables/tables.ts`) answers `min` and `max` as a number, an ISO date string or `null`, and `sum` and `avg` as a number or `null`.
- **Filter shapes and boolean operators** (LIST-069, -070): `parseFilterInput` (`src/presentation/api/tables/list-records-filter.ts`), which the trash reads its filter through too.

---

## US-RECORDS-API-FILTERING-SORTING-SEARCH: Server-side Paging and Search

**As a** developer whose users page through a large table and search it,
**I want to** have `page` and `q` actually honoured by the server, and my search term treated as literal text whatever its case and its accents,
**so that** the grid never denies the existence of a record that is sitting in the table two pages further on.

This story owns the `page` and `q` query parameters of the list route, and the contract for
what a search TERM means: matched literally rather than as a LIKE pattern, and
matched regardless of case and of accents, identically on SQLite and PostgreSQL. A `filter` keeps
comparing accents as written: only a search sets them aside.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                         | Status |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-LIST-028                        | `page=2` serves the second window of rows, sharing no record with `page=1` (server-side paging)                                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-029                        | The envelope echoes the REQUESTED page (`page=3` answers `"page": 3`), not a page recomputed from an unmoved `offset`                                                                                                                             | ✅     |
| API-TABLES-RECORDS-LIST-030                        | `offset` takes precedence when both `offset` and `page` are supplied; `page` applies only in `offset`'s absence                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-031                        | `q` finds a matching record that exists only beyond the first page, with no false "no match" for data present in the table                                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-032                        | `pagination.total` reports the FILTERED count when `q` is supplied, so the pager does not offer pages of non-matching rows                                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-033                        | A `q` term matching no row returns an empty `records` array and `total: 0` (inverse control for LIST-031)                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-LIST-034                        | A `%` in a `q` term is matched literally instead of acting as a LIKE wildcard                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-035                        | A `_` in a `q` term is matched literally instead of acting as a LIKE wildcard                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-036                        | A `\` in a `q` term is matched literally instead of consuming the next character as an escape                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-SEARCH-ESCAPING-REGRESSION | An operator searches for text containing LIKE metacharacters                                                                                                                                                                                      | [ ]    |
| API-TABLES-RECORDS-LIST-037                        | A `contains` filter matches regardless of the case of the term or the data, identically on SQLite and PostgreSQL                                                                                                                                  | ✅     |
| API-TABLES-RECORDS-LIST-038                        | `startsWith` and `endsWith` filters match regardless of case, and still anchor                                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-039                        | A `?q=` search matches regardless of case, on both engines                                                                                                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-040                        | The list response echoes the trimmed term as `appliedQuery`, so the grid knows the filtering already happened                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-LIST-041                        | With no term (or an empty/whitespace one) `appliedQuery` is PRESENT carrying `null`, and the page is unfiltered                                                                                                                                   | ✅     |
| API-TABLES-RECORDS-LIST-042                        | The trash branch (`?deleted=true`) OMITS `appliedQuery` entirely, because it does not search (inverse control for 040/041)                                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-050                        | A `limit` above the 100-row ceiling returns 400 (not 500), one past the ceiling is refused, and the ceiling itself is served                                                                                                                      | ✅     |
| API-TABLES-RECORDS-LIST-051                        | A `limit` or `offset` below its floor or non-numeric returns 400; a large-but-valid `offset` past the last row still returns 200                                                                                                                  | ✅     |
| API-TABLES-RECORDS-LIST-052                        | A caller who may not read the table gets 404, not 400, for the same out-of-range `limit`: the guard runs after the read gate                                                                                                                      | ✅     |
| API-TABLES-RECORDS-LIST-081                        | A `between` condition keeps the values from the first to the second of its two-item value, both ends included, on a number and on a date                                                                                                          | ✅     |
| API-TABLES-RECORDS-LIST-082                        | A `between` condition whose value is not a two-item list is refused with 400, naming the operator                                                                                                                                                 | ✅     |
| API-TABLES-RECORDS-LIST-BETWEEN-REGRESSION         | A dispatcher lists the shipments of a weight band and of one month, and a half-written range is refused                                                                                                                                           | [ ]    |
| API-TABLES-RECORDS-LIST-111                        | When nothing matches exactly, a `?q=` search finds the record one wrong, missing, extra or swapped letter away, on both engines and on PostgreSQL with no extension installed; a word under four letters or a wrong first letter is not corrected | ✅     |
| API-TABLES-RECORDS-LIST-112                        | A `?q=` search with exact matches answers only them: a record one letter away never joins them                                                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-113                        | A `?q=` search tolerating a typo never matches through a field the reader may not read, and its total counts only the records she may read                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-114                        | A `?q=` search on a table searched by word finds, through its word-indexed field, the record one letter away from the query                                                                                                                       | ✅     |
| API-TABLES-RECORDS-LIST-115                        | A `?q=` search corrects whole words, a word inside an email address on SQLite, and never a word inside a quoted phrase                                                                                                                            | ✅     |
| API-TABLES-RECORDS-LIST-119                        | A `?q=` search finds a record whatever the accents and the capitals of the term or of the record, in both directions and on both engines: "zdenek tredier" finds « Zdeněk Trédier », « ÉLODIE » finds "Elodie"                                    | ✅     |
| API-TABLES-RECORDS-LIST-120                        | A record written with an accent and one written without answer the same `?q=` search together, and the total and the pages count both                                                                                                             | ✅     |
| API-TABLES-RECORDS-LIST-121                        | In a `?q=` search, `*`, `?`, `[`, `.` and `(` are matched as written, beside an accented letter included                                                                                                                                          | ✅     |
| API-TABLES-RECORDS-LIST-122                        | A long `?q=` term is matched whole: a title of 240 letters typed without its accents finds its record, and the same title with another last letter finds none, however alike their openings                                                       | ✅     |
| API-TABLES-RECORDS-LIST-TYPO-REGRESSION            | An accountant searches her document register, and an exact match is never joined by a record one letter away                                                                                                                                      | [ ]    |

> **`between` (LIST-081, -082).** `{ "field", "operator": "between", "value": [low, high] }` keeps
> the values from the first to the second, both ends included, on a number and on a date. A value
> that is not exactly two items is a malformed request (400), never an empty list that reads like
> "nothing matched".

> **Out-of-range pagination (LIST-050..052).** A `limit` is a whole number from 1 to 100, an
> `offset` a whole number from 0. Anything else is refused with `400`, on the list and in the trash
> (`?deleted=true`). `MAX_PAGE_SIZE` (`src/domain/models/api/common.ts`) is read by the request guard
> and by the response schema alike.
>
> **A page component cannot ask for more either.** A grid's `pagination.pageSize`
> and a binding's `dataSource.pagination.pageSize` are refused at validation
> above the same 100, and the sizes a grid offers stop at 100
> (`APP-PAGES-DATATABLE-PAGESIZE-001..003`), so the ceiling reaches the author
> in their config rather than a reader as a failed page.
>
> **400, not a silent clamp.** A client walking a table with `offset += limit` at `limit=500` while
> being served 100 rows would skip 400 rows per step and never be told.
>
> A `page` which is not a positive number is ignored rather than rejected (LIST-030).
>
> **LIST-052.** The check runs after the table's read gate, so a caller who may not read the table
> gets the `404` of a missing table.

> **`appliedQuery` (LIST-040..042).** `?q=` is honoured server-side, and the response says so: the
> table island reads that declaration, by the PRESENCE of the key, to decide whether to narrow the
> page again in memory.
>
> **Three states, and `null` is not absence** (`src/domain/models/api/search-term.ts`).
> A term echoes the trimmed term; no term echoes `null`; a branch that does not
> search OMITS the key. The trash discards `?q=`, so it omits the key and the client keeps filtering.

> **Paging and search on the list route (LIST-028..033).** `page` and `q` are
> read by the server: `page=2` returns the second page of rows, and `q` searches
> the whole table, so a record beyond the first page is found and
> `pagination.total` counts the filtered rows.
>
> **Precedence rule:** `offset` wins when both `offset` and `page` are sent.
> `page` is a convenience alias meaning `offset = (page - 1) * limit`, applied
> only when `offset` is absent.
> **Not in scope:** `order` is not read; use `sort=field:desc`.

### Implementation References

- Spec file: [`specs/records-api/filtering-sorting/server-side-paging-and-search.spec.ts`](../../../../specs/records-api/filtering-sorting/server-side-paging-and-search.spec.ts)

---

## Query Parameter Reference

| Parameter    | Description                                                                | Example                          |
| ------------ | -------------------------------------------------------------------------- | -------------------------------- |
| `limit`      | Maximum records to return                                                  | `?limit=20`                      |
| `offset`     | Number of records to skip                                                  | `?offset=40`                     |
| `sort`       | Sort field(s) and direction                                                | `?sort=name:asc,created_at:desc` |
| `fields`     | Fields to include in response                                              | `?fields=id,name,status`         |
| `view`       | Apply saved view configuration                                             | `?view=2`                        |
| `groupBy`    | Group records by field                                                     | `?groupBy=status`                |
| `groupLimit` | With `groupBy`: only the first groups of the first level, and `groupTotal` | `?groupBy=hotel&groupLimit=50`   |
| `aggregate`  | Aggregation functions                                                      | `?aggregate=sum:amount`          |
| `filter`     | Filter conditions (JSON)                                                   | `?filter={"status":"active"}`    |
| `expand`     | Related records to embed                                                   | `?expand=customer,lines`         |

---

## US-RECORDS-API-FILTERING-SORTING-AGGREGATE-READ: Aggregate read

**As a** developer drawing a KPI or a chart from a table,
**I want to** ask the records API for the figure itself — a count, a sum, one total per category or per month — computed over every matching record,
**so that** a dashboard widget costs one small request and shows the true figure at any table size, instead of reading the first 100 records and computing a figure that is wrong past them.

`GET /api/tables/:tableId/aggregate` answers figures and never rows. It takes the list endpoint's
`filter` and `aggregate` grammar and its `q` search term unchanged, adds `groupBy` (one group per value) and `interval`
(`day`, `week`, `month`, `quarter` or `year`, which buckets a date field by calendar and names each
group by the bucket's first day), and answers `aggregations` — always, the count alone when no
aggregate is named — and `groups` when grouped. Every field the read names is checked exactly as
the list endpoint checks it, and a refusal is a `404`. A grouping wider than 500 groups is refused
with a `400` rather than answered in part: a chart missing its 501st category reads as a true
chart. The read's cost does not grow with the table: the database returns one row per group and
one total, never the records. A kept answer (ADR-070) gives the read two costs, read right after a
write and asked again with nothing written since, and each is compared with its own kind.

The figures in these criteria are computed over 250 deals whose first 100 give different answers
for every figure that matters, so a read that sees one page cannot pass.

**The figures of a view (`-019`, `-020`, DEC-1651).** `view=<id>` computes the figures over one view
of the table: the view's filters apply first, then `filter` and `q`. The read is judged by the view's
own read grant, so it answers exactly the callers the view's records answer: a visitor with no
account for a view declaring `public: true`, over the fields that view shows; a view the caller may
not read, or one that does not exist, refused as its records are. A KPI bound to a view asks this
read instead of reducing a page of the view's records in the browser.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                         | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-AGGREGATE-001        | Answers the count, sum, average, minimum and maximum over every matching record, with no records in the response; with no aggregate named it answers the count alone                                                                                              | ✅     |
| API-TABLES-RECORDS-AGGREGATE-002        | Groups every matching record by a field and answers each group its own count and totals, beside the totals of the whole read                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-AGGREGATE-003        | Buckets a date field by calendar interval, naming each group by its first day as an ISO date                                                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-AGGREGATE-004        | Applies the list endpoint's filter grammar before aggregating                                                                                                                                                                                                     | ✅     |
| API-TABLES-RECORDS-AGGREGATE-005        | Refuses with 404 an aggregate, a grouping or a filter on a field the caller may not read, exactly as the list endpoint does, while the same caller aggregates a readable field                                                                                    | ✅     |
| API-TABLES-RECORDS-AGGREGATE-006        | Refuses with 400 a grouping that would produce more than 500 groups, rather than answering part of it                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-AGGREGATE-007        | On both database engines, a grouped aggregate read over ten times as many records costs the same statements and reads the same number of rows, compared read right after a write with read right after a write, and asked again with asked again                  | ✅     |
| API-TABLES-RECORDS-AGGREGATE-008        | Narrows the figures by a `q` search term exactly as the list endpoint narrows its rows, together with the filter; a blank term searches nothing                                                                                                                   | ✅     |
| API-TABLES-RECORDS-AGGREGATE-REGRESSION | A dashboard reads true figures over a whole table, grouped, bucketed, filtered and permission-checked                                                                                                                                                             | ✅     |
| API-TABLES-RECORDS-AGGREGATE-009        | On both database engines, `binWidth` groups a number field into ranges aligned on multiples of the width, answers every range from the smallest to the largest value with empty ones at 0, names each by its lower bound, and keeps records without a value apart | ✅     |
| API-TABLES-RECORDS-AGGREGATE-010        | On both database engines, `binCount` cuts the span from the smallest to the largest value into that many equal ranges, the largest value in the last one, and answers the cut as `bins`                                                                           | ✅     |
| API-TABLES-RECORDS-AGGREGATE-011        | On both database engines, `countDistinct` answers the number of different non-empty values of a field and `countEmpty` the number of records leaving it empty, over the whole read and per group                                                                  | ✅     |
| API-TABLES-RECORDS-AGGREGATE-012        | Refuses with 400 bins on a field holding no number, both bin parameters at once, bins beside `interval`, more than 100 bins by count, bins making more than 500 groups, and a distinct or empty count without a field                                             | ✅     |
| API-TABLES-RECORDS-AGGREGATE-013        | Refuses with 404 bins, a distinct count or an empty count on a field the caller may not read, while a caller who may read it gets the figures                                                                                                                     | ✅     |
| API-TABLES-RECORDS-AGGREGATE-019        | With a view named, answers the figures over the view's records only, its filters applied before the filter sent beside it                                                                                                                                         | ✅     |
| API-TABLES-RECORDS-AGGREGATE-020        | With a view named, answers every caller the status the view's records answer: a visitor the public view's figures over its own fields only, and a member a view kept to admins or one that does not exist as the records do                                       | ✅     |

### Distribution of a field (009–013)

A column-statistics panel reads three figures: a number field cut into ranges (a histogram), the number of different values of a field, and the number of records leaving it empty. They are computed here, by the database, under the same row rules and field read rules as every other figure, and the chart and the KPI read them.

- `binWidth=50` with `groupBy=amount` names each group by the lower bound of its range (`"0"`, `"50"`), each range closed below and open above, a value's range being `floor(round(value ÷ width, 9))` so a decimal on a boundary lands the same way on both engines. `binCount=4` takes the minimum and maximum first, then cuts the span into four equal ranges, the maximum in the last. Every range between the first and the last is answered, an empty one at count 0; the records without a value are the one group without a name, after the ranges. The answer gains `bins: { start, width, count }`.
- `amount:countDistinct` and `coupon:countEmpty` (and the JSON form `{"countDistinct":["customer"]}`) are answered under `aggregations.countDistinct` and `aggregations.countEmpty`, whole numbers, 0 over no records. `countEmpty` counts by the filter's own `isEmpty` rule.
- The 500-group refusal holds, counted over the ranges plus the group without a value; `binCount` stops at 100.

Shape and reasons: DEC-1562.

### Implementation References

- Spec file: [`specs/records-api/filtering-sorting/aggregate-read.spec.ts`](../../../../specs/records-api/filtering-sorting/aggregate-read.spec.ts)
- Wire contract: `aggregateRecordsQuerySchema`, `aggregateRecordsResponseSchema` and `MAX_AGGREGATE_GROUPS` (`src/domain/models/api/tables/aggregate.ts`). The response's group shape is the list response's own (`recordGroupSchema`), so a group means one thing on both routes.
- The route sits beside the list route in `src/presentation/api/tables/record-routes.ts`, as `GET /api/tables/:tableId/aggregate` — a path of its own, so it cannot be read as a record id. It reuses the list route's parsing (`parseAggregateParam`, the filter parser in `list-records-filter.ts`) and its field checks (`validateAggregateParam`, `validateGroupByParam` in `field-permission-validation.ts`), and the same table read gate.
- The figures come from SQL: `computeAggregations` answers the ungrouped block in one statement; the grouped block is one `GROUP BY` statement (with the calendar truncation per dialect for `interval`) with a `LIMIT 501` to detect the 400 without reading further. Row-level read rules and lookup masks apply as they do to the list's `COUNT(*)`.
- `X-Sovrium-Db-Rows` (`-007`) is the row-count seam described in [query-cost.md](query-cost.md).
- Decision: DEC-265.

---

## US-RECORDS-API-FILTERING-SORTING-EXPAND: Related rows nested in one read

**As a** developer showing orders with their customer, their tags and their lines,
**I want to** ask the records API to embed the records each relationship links to, in the same response as the rows that link them,
**so that** one request draws the whole screen, instead of one request per related table and a join in the browser, while every embedded row stays under the read rules of the table it comes from.

`expand` names relationship fields of the table read, on the list and on the single-record read.
Each record gains `_expanded`, keyed by field name: one record or `null` for a link to one
record, a list (at most 100) for a link to many, whether it is a many-to-many or the rows of
another table pointing back. The stored key stays in `fields`. An embedded record is the related
table's record as that table's own read answers the caller: the fields she may read there, its id
and its timestamps, and its own links as keys, so an expansion is one level deep. A related row
she may not read is not embedded, and a relationship to a table she may not read is left out, as
is any name the read cannot honour: the answer never tells one from the other.

### API Request

```
GET /api/tables/orders/records?expand=customer,tags,lines
GET /api/tables/orders/records/1?expand=customer,lines
GET /api/tables/orders/records?fields=reference&expand=customer
```

### Response (one record)

```json
{
  "id": "1",
  "fields": { "reference": "PO-1001", "customer": "1", "tags": ["1"], "lines": ["1", "3"] },
  "_expanded": {
    "customer": { "id": "1", "fields": { "name": "Atelier Nord", "visibility": "team" } },
    "tags": [{ "id": "1", "fields": { "name": "urgent", "visibility": "team", "orders": ["1"] } }],
    "lines": [
      {
        "id": "1",
        "fields": { "product": "Oak table", "status": "confirmed", "purchase_order": "1" }
      },
      {
        "id": "3",
        "fields": { "product": "Linen runner", "status": "confirmed", "purchase_order": "1" }
      }
    ]
  }
}
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                           | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-EXPAND-001        | A to-one relationship named in `expand` embeds the linked record under `_expanded`, the stored key unchanged in `fields`, and `null` for a record that links none                                                   | ✅     |
| API-TABLES-RECORDS-EXPAND-002        | A many-to-many relationship named in `expand` embeds the linked records in the order `fields` lists their ids, and an empty list for a record that links none                                                       | ✅     |
| API-TABLES-RECORDS-EXPAND-003        | A one-to-many relationship named in `expand` embeds the records pointing back, each keeping its own links as keys with nothing expanded inside it                                                                   | ✅     |
| API-TABLES-RECORDS-EXPAND-004        | The single-record read embeds the same related records as the list read for the same `expand`                                                                                                                       | ✅     |
| API-TABLES-RECORDS-EXPAND-005        | An embedded record carries only the fields the caller may read on its own table, for a to-one, a many-to-many and a one-to-many link, while an admin gets every field                                               | ✅     |
| API-TABLES-RECORDS-EXPAND-006        | A related row the caller's row rule on its own table hides is not embedded, a to-one link reading as `null` like no link and a to-many list leaving it out, while an admin gets it                                  | ✅     |
| API-TABLES-RECORDS-EXPAND-007        | A relationship to a table the caller may not read is left out of `_expanded`, answering exactly as a name the table does not have, while an admin gets it embedded                                                  | ✅     |
| API-TABLES-RECORDS-EXPAND-008        | A name that is not a relationship, a dotted path or a relationship the caller may not read is left out without failing the read, and no `_expanded` is sent when nothing is left                                    | ✅     |
| API-TABLES-RECORDS-EXPAND-009        | A `fields` selection trims the record and not the expansion: a relationship left out of `fields` is still embedded                                                                                                  | ✅     |
| API-TABLES-RECORDS-EXPAND-010        | A to-many embedded list holds at most the first 100 linked records, while `fields` still lists every linked id                                                                                                      | ✅     |
| API-TABLES-RECORDS-EXPAND-011        | On both database engines, a page of 50 records with three expansions costs the same statements as a page of 5                                                                                                       | ✅     |
| API-TABLES-RECORDS-EXPAND-012        | A member's single-record read embeds `null` for a to-one related row her row rule hides, as the list read does                                                                                                      | ✅     |
| API-TABLES-RECORDS-EXPAND-013        | With a `fields` selection that leaves the relationships out, the embedded rows follow each related table's row rule exactly as without the selection                                                                | ✅     |
| API-TABLES-RECORDS-EXPAND-014        | A signed-out visitor reading a public table embeds the related rows a direct read lets her read, `null` for a row its rule hides, and leaves out a relationship to a table only signed-in accounts read             | ✅     |
| API-TABLES-RECORDS-EXPAND-015        | A relationship into a scope table embeds only the rows a grant names the caller, a to-one link to another row reading as `null` and a to-many list leaving it out                                                   | ✅     |
| API-TABLES-RECORDS-EXPAND-016        | A soft-deleted record read with `includeDeleted` and a `fields` selection that leaves its relationships out embeds the same related records as without the selection, a trashed related record never being embedded | ✅     |
| API-TABLES-RECORDS-EXPAND-017        | An `expand` naming more than 10 distinct fields is refused with `400` and one fixed sentence on the list and the single-record read, while 10 names are read                                                        | ✅     |
| API-TABLES-RECORDS-EXPAND-018        | One related table embeds at most 1,000 records into one read, the to-many lists past that cut in page order while `fields` keeps every id, and a to-one link is never cut                                           | ✅     |
| API-TABLES-RECORDS-EXPAND-019        | Two links to many into one related table share its 1,000-record allowance in `expand`'s order, a list cut where the allowance ends, and a related record already embedded costs nothing more                        | ✅     |
| API-TABLES-RECORDS-EXPAND-020        | A caller who may not read the table gets the same answer with 11 `expand` names as with one, on the list and the single-record read, the refusal of too many names never coming before the table's own              | ✅     |
| API-TABLES-RECORDS-EXPAND-REGRESSION | An order desk reads its orders with their customers, tags and lines in one request, each under its own table's rules                                                                                                | ✅     |

### Implementation References

- Spec file: [`specs/records-api/filtering-sorting/related-rows-nested-in-one-read.spec.ts`](../../../../specs/records-api/filtering-sorting/related-rows-nested-in-one-read.spec.ts)
- Decision: DEC-1560 (the parameter, the answer key, the rules, the bound, the wire contract and the manual text) and its Amendment A1 (who applies the row rule, the ceilings, the trash, the recorded limits).
- One application function, `expandRelatedRecords` (a new module beside `list-records-program.ts`), called from `buildRecordPage` (`list-records-program.ts`) and from the single-record road of `shapeRecordsForReader` (`read-record-programs.ts`). It judges every id it will embed through one `readableKeys` call per related table (the related table's row rule and scope grants), then reads the survivors once per page through `createListRecordsProgram` with an `id in […]` filter for the same caller, which brings that table's grant, field projection, lookup masks and attachment URLs (the program does not apply the row rule itself: the records route pushes it into its filter).
- Ceilings (A1.4): at most 10 names per request (`400` past that), at most 1,000 to-many records per related table per read (later lists cut in page order), to-one links never cut.
- Recorded limits (A1.6, A1.9): a related table read only through an assignment role, a read password or a row grant may be left out of `_expanded`, as its `_display` label is; the automation steps take no `expand` until their authority is decided. The batching to copy is `planNestedListBatch` (`src/presentation/render/resolve/nested-list-batch.ts`), which the application layer cannot import.
- `labels` (`src/domain/models/api/tables/params.ts`) is not widened: its wire shape stays one string per field under `_display`.
- `-011` uses the query-count seam of [query-cost.md](query-cost.md) (`SOVRIUM_DB_QUERY_HEADER=on`).

---

## US-RECORDS-API-FILTERING-SORTING-REQUEST-BOUNDS: Bounded list request parameters

**As a** developer calling the records list from a script, a page or another service,
**I want to** know how much one list request may ask for, and be told with a `400` naming the limit when I ask for more,
**so that** a request I build by mistake fails at once with a reason I can act on, instead of an error the server cannot explain, while every request a page or a person would really send stays accepted.

Every parameter of the list a reader writes has a bound beside `limit` (100) and `expand` (10 names),
read from the request's own text and never from the table:

| Parameter                                                                | Bound                                                                                                                                                                                               |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filter`, `numerator`, `denominator`                                     | at most 8,192 characters; at most 100 conditions at every depth; groups at most 3 levels below the top-level `and` list; a list of at most 500 values; a compared value of at most 1,000 characters |
| `filterByFormula`                                                        | at most 8,192 characters and 100 conditions; a compared value of at most 1,000 characters                                                                                                           |
| `sort`                                                                   | at most 10 fields, each named once                                                                                                                                                                  |
| `groupBy`                                                                | at most 3 levels, each a different field (the three a view may declare)                                                                                                                             |
| `fields`                                                                 | at most 200 names, each named once                                                                                                                                                                  |
| `q`                                                                      | at most 500 characters, once trimmed                                                                                                                                                                |
| `aggregate`                                                              | at most 8,192 characters and 20 figures (each function on each field, and `count`)                                                                                                                  |
| `POST /api/reads`                                                        | each query value at most 8,192 characters, so an entry never carries more than a `GET` could                                                                                                        |
| `labels`                                                                 | at most 200 pairs                                                                                                                                                                                   |
| every other parameter the list reads (`expand`, `labels`, `dayField`, …) | at most 8,192 characters                                                                                                                                                                            |
| a live subscription's `fields`, `filter`                                 | as the list's `fields`; a compared value of at most 1,000 characters                                                                                                                                |
| a page's search box                                                      | stops at 500 characters as the reader types or pastes                                                                                                                                               |

Over a bound the read answers `400` `VALIDATION_ERROR`, its message naming the parameter and the
limit, on the list, in the trash, on the aggregate read, on a view's records and inside a batch.
The bounds are checked after the table's read gate and before any other check of the parameters,
so a caller who may not read the table still gets its `404`, and a refusal for size is the same
whichever fields the request names. Decision: DEC-1831 (and its Amendment 1).

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                         | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-RECORDS-LIST-092               | A filter holding more than 100 conditions, counted at every depth, is refused with 400 naming the limit, on the list and in the trash, while a filter of exactly 100 conditions is answered                                                       | ✅     |
| API-TABLES-RECORDS-LIST-093               | A filter nesting groups more than 3 levels below its top-level and list is refused with 400 naming the limit, while 3 levels are answered                                                                                                         | ✅     |
| API-TABLES-RECORDS-LIST-094               | A condition whose list holds more than 500 values is refused with 400 naming the limit, while a list of 500 values is answered                                                                                                                    | ✅     |
| API-TABLES-RECORDS-LIST-095               | A compared value longer than 1000 characters is refused with 400 naming the limit, in the JSON filter and in the field:value shortcut, while a value of 1000 characters is answered                                                               | ✅     |
| API-TABLES-RECORDS-LIST-096               | A filter or filterByFormula longer than 8192 characters, or a formula of more than 100 conditions, is refused with 400 naming the limit, while a filter of 8192 characters is answered                                                            | ✅     |
| API-TABLES-RECORDS-LIST-097               | A sort naming more than 10 fields, or one field twice, is refused with 400 naming the limit, while 10 different fields are answered                                                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-098               | A groupBy naming more than 3 levels, or one field twice, is refused with 400 naming the limit, while 3 different levels are answered                                                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-099               | A fields selection of more than 200 names, or one name twice, is refused with 400 naming the limit, while 200 different names are answered                                                                                                        | ✅     |
| API-TABLES-RECORDS-LIST-100               | A q search term longer than 500 characters is refused with 400 naming the limit, while a term of 500 characters is answered                                                                                                                       | ✅     |
| API-TABLES-RECORDS-LIST-101               | An aggregate asking more than 20 figures is refused with 400 naming the limit, while 20 figures are answered                                                                                                                                      | ✅     |
| API-TABLES-RECORDS-LIST-102               | A caller who may not read the table gets the same 404 for a request over a bound, a filter within bounds naming a field she may not read still answers 404, and a filter over a bound answers the same 400 whichever fields it names              | ✅     |
| API-TABLES-RECORDS-LIST-103               | The aggregate read, the records of a view and the export hold the same bounds: an over-bound filter or sort there, and an export naming more than 500 records, are refused with 400 naming the limit                                              | ✅     |
| API-TABLES-RECORDS-LIST-104               | Inside a batch read an entry over a bound answers 400 naming the limit while its sibling entry is answered, and a batch whose query value is longer than 8192 characters is refused whole with 400 naming the limit                               | ✅     |
| API-TABLES-RECORDS-LIST-105               | On both engines a filter at every bound at once, 100 conditions with groups 3 levels deep and a list of 500 values, is answered with exactly the records it matches                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-106               | A live subscription whose fields name more than 200 names or one name twice, or whose filter compares a value longer than 1000 characters, is refused with 400 naming the limit before it opens, after the 404 of a table the caller may not read | ✅     |
| API-TABLES-RECORDS-LIST-107               | Labels of more than 200 pairs, or an expand, labels or dayField text longer than 8192 characters, are refused with 400 naming the limit, while 200 label pairs are answered                                                                       | ✅     |
| API-TABLES-RECORDS-LIST-108               | The text typed or pasted into a page search box stops at 500 characters, the term the list accepts, so the box never sends a search the list refuses                                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-109               | A filterByFormula comparing a value longer than 1000 characters is refused with 400 naming the limit, as a filter does, while a value of 1000 characters is answered                                                                              | ✅     |
| API-TABLES-RECORDS-LIST-110               | A page opened at an address carrying a search term longer than 500 characters shows its search box holding the first 500, the term the list accepts                                                                                               | ✅     |
| API-TABLES-RECORDS-LIST-BOUNDS-REGRESSION | A developer's script learns the limits of a list request from the refusals and stays within them                                                                                                                                                  | ✅     |

### Implementation References

- Spec file: [`specs/records-api/filtering-sorting/bounded-list-request-parameters.spec.ts`](../../../../specs/records-api/filtering-sorting/bounded-list-request-parameters.spec.ts)
- The bounds and their checkers: `src/domain/models/api/tables/list-parameter-bounds.ts` (pure, field-blind, never recursing past the group bound), with its unit test.
- Where they are called: the list and trash branches (`src/presentation/api/tables/record-read-handlers.ts`), the aggregate read (`aggregate-handlers.ts`), a view's records (`view-records-handler.ts`), the export (`export-handlers.ts`), each after its read gate and before `parseFilter`; the batch read's entry schema (`src/domain/models/api/tables/batch-reads.ts`, its query value).
- A statement either engine refuses for its size (an expression too deep, too many bound values) answers 400 too, never 500; within these bounds no request should reach one, and `-105` holds that on both engines.
- The engine's own reads never send more: a page's `fields` naming more than 200 fields asks every field instead.
- The filter bar of a page (DEC-1826) keeps its own, narrower bound of 20 conditions and one level of grouping: the API's bound is wider because a script legitimately sends more than a person builds by hand.

---

## Regression Tests

| Spec ID                                              | Owning story                                    | Workflow                                                           | Status |
| ---------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------ | ------ |
| `API-TABLES-RECORDS-LIST-REGRESSION`                 | US-RECORDS-API-FILTERING-SORTING-LISTING        | Developer lists, sorts, pages and trims columns                    | `[x]`  |
| `API-TABLES-RECORDS-LIST-REGRESSION-2`               | US-RECORDS-API-FILTERING-SORTING-LISTING        | A team sorts a board and the rows with no value stay at the bottom | `[ ]`  |
| `API-TABLES-RECORDS-LIST-CONDITIONAL-REGRESSION`     | US-RECORDS-API-FILTERING-SORTING-LISTING        | Developer revalidates a list with its `ETag`                       | `[ ]`  |
| `API-TABLES-RECORDS-LIST-GROUPING-REGRESSION`        | US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING | Developer queries through views, grouping and aggregation          | `[x]`  |
| `API-TABLES-RECORDS-LIST-PAGING-SEARCH-REGRESSION`   | US-RECORDS-API-FILTERING-SORTING-SEARCH         | Developer pages through a catalogue and searches it server-side    | `[ ]`  |
| `API-TABLES-RECORDS-LIST-SEARCH-ESCAPING-REGRESSION` | US-RECORDS-API-FILTERING-SORTING-SEARCH         | An operator searches for text containing LIKE metacharacters       | `[x]`  |
| `API-TABLES-RECORDS-LIST-CASE-FOLDING-REGRESSION`    | US-RECORDS-API-FILTERING-SORTING-SEARCH         | An operator finds a row whatever case they type                    | `[x]`  |
| `API-TABLES-RECORDS-LIST-BETWEEN-REGRESSION`         | US-RECORDS-API-FILTERING-SORTING-SEARCH         | A dispatcher lists the shipments of a weight band and of one month | `[ ]`  |
| `API-TABLES-RECORDS-AGGREGATE-REGRESSION`            | US-RECORDS-API-FILTERING-SORTING-AGGREGATE-READ | A dashboard reads true figures over a whole table                  | `[x]`  |
| `API-TABLES-RECORDS-EXPAND-REGRESSION`               | US-RECORDS-API-FILTERING-SORTING-EXPAND         | An order desk reads orders with their related rows in one request  | `[x]`  |
| `API-TABLES-RECORDS-LIST-BOUNDS-REGRESSION`          | US-RECORDS-API-FILTERING-SORTING-REQUEST-BOUNDS | A script learns the limits of a list request and stays within them | `[x]`  |

Coverage is collective across a file's `@regression` tests, which is why the
search story carries three siblings: the paging and search workflow, the escaping of LIKE
metacharacters, and case folding, each on its own data.

---

## Coverage Summary

| User Story                                      | Title                                          | Spec Count | Status   |
| ----------------------------------------------- | ---------------------------------------------- | ---------- | -------- |
| US-RECORDS-API-FILTERING-SORTING-LISTING        | Listing, Sorting and Field Selection           | 30         | Partial  |
| US-RECORDS-API-FILTERING-SORTING-VIEWS-GROUPING | Views, Grouping, Aggregation and Filter Safety | 14         | Complete |
| US-RECORDS-API-FILTERING-SORTING-SEARCH         | Server-side Paging and Search                  | 28         | Partial  |
| US-RECORDS-API-FILTERING-SORTING-AGGREGATE-READ | Aggregate read                                 | 13         | Complete |
| US-RECORDS-API-FILTERING-SORTING-EXPAND         | Related rows nested in one read                | 20         | Complete |
| US-RECORDS-API-FILTERING-SORTING-REQUEST-BOUNDS | Bounded list request parameters                | 19         | Complete |
| **Total**                                       |                                                | **117**    |          |
