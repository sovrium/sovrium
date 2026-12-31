# Filtering, Sorting and Pagination

> Page through a table's records, sort them, pick the columns returned, and revalidate a list cheaply: every list parameter is listed after the page.

Use when the person asks: "get the next 20 contacts", "sort tasks by priority then name", "only return the name and status columns", "walk through every record of a big table".

## Operation

`GET /api/tables/:tableId/records`; on MCP, `{app}_{table}_list`. It answers the list envelope, never a bare array. Every parameter is optional and they combine freely. Filters are in **Filtering Records**, search in **Searching Records**.

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/tasks/records?limit=20&page=3&sort=priority:desc,name:asc&fields=id,name,status"
```

## Constraints on paging

- Page with `limit` and `offset`, or with `page`, which counts from 1: `limit=20&offset=40` and `limit=20&page=3` return the same rows 41 to 60.
- `total` counts every matching row; the envelope adds `totalPages`, `hasNextPage` and `hasPreviousPage`.
- `limit` runs from `1` to `100`, `offset` from `0`. Anything else (`?limit=0`, `?limit=500`, `?offset=-5`) is refused with `400` naming the range. Nothing is clamped, so walk a large table in pages of 100.
- A page component naming a page size over 100 is refused at validate.
- `page` applies only when the request sends no `offset`. A `page` that is not a positive number is ignored: you get the first page.
- `order` is accepted and never read: `?order=desc` returns ascending rows. Put the direction in `sort`.
- Every list answer carries an `ETag` over the rows and fields you receive. Send it back in `If-None-Match`: an unchanged list answers `304` with no body. A view's records route does the same.

## Constraints on sort and columns

- `sort` takes comma-separated `field:direction` segments, leftmost first, ascending unless a segment says `desc`.
- This list sorts a single-select by its stored value, alphabetically; a view's records route sorts it in the declared option order. Text sorts alphabetically whatever the capitals, on both engines. A record with no value comes last in both directions.
- `fields` reads only the named columns. Each record still carries `id`, `createdAt`, `updatedAt` and its authorship keys.
- A misspelt name in `fields` selects nothing and raises no error: check a selection against what it returns.
- A many-to-many field is returned only when `fields` names it. A field you may not read is left out of an ordinary `200`.
- A sort on a field you may not read, or one the table lacks, answers `404`.

## Prove it live

`?limit=500` answers `400` naming the range; `?limit=100` answers `200` with `hasNextPage: true` on a table of more than 100 rows.

## Every parameter the list reads

<!-- sovrium:options listRecordsQuerySchema -->
