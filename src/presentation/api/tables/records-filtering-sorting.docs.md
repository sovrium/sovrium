# Filtering, Sorting and Pagination

> The query grammar of the list endpoint: every parameter it reads, the three that behave unlike their neighbours, and the two mistakes that return a wrong answer instead of an error.

`GET /api/tables/:tableId/records` answers with the list envelope, never a bare array. Every parameter is optional, and they combine freely.

```
GET /api/tables/tasks/records?limit=10&sort=priority:desc,name:asc&fields=id,name,status
```

## Paging

Page with `limit` and `offset`, or with `page`, which counts from 1.

```
GET /api/tables/tasks/records?limit=20&offset=40   # rows 41–60
GET /api/tables/tasks/records?limit=20&page=3      # the same rows
```

`total` counts every matching row; the envelope adds `totalPages`, `hasNextPage` and `hasPreviousPage`.

:::details Paging limits

- `limit` runs from `1` to `100`, `offset` from `0`. Anything else (`?limit=0`, `?limit=500`, `?offset=-5`) is refused with `400` naming the range. Nothing is clamped, so walk a large table in pages of 100.
- A page component naming a page size over 100 is refused at validate.
- `page` applies only when the request sends no `offset`. A `page` that is not a positive number is ignored: you get the first page.
- `order` is accepted and never read: `?order=desc` returns ascending rows. Put the direction in `sort`.

:::

## Revalidating a list

Every list answer carries an `ETag` over the rows and fields you receive. Send it back in `If-None-Match`: an unchanged list answers `304` with no body. A view's records route does the same.

## Sorting

`sort` takes comma-separated `field:direction` segments, leftmost first. A segment sorts ascending unless it says `desc`.

```
GET /api/tables/tasks/records?sort=priority:desc,name:asc
```

A single-select sorts in its declared option order. Text sorts alphabetically whatever the capitals, on both engines. A record with no value comes last in both directions.

## Choosing columns

`fields` reads only the named columns. Each record still carries `id`, `createdAt`, `updatedAt` and its authorship keys.

```
GET /api/tables/contacts/records?fields=id,name,status
```

:::details What `fields` does not report

- A misspelt name selects nothing and raises no error. Check a selection against what it returns.
- A many-to-many field is returned only when `fields` names it.
- A field you may not read is left out of an ordinary `200`.

:::

## Relationship labels

A link stores the related record's key. A field with a `displayField` also carries that record's label under `_display`:

```
{ "id": "7", "fields": { "channel": 30 }, "_display": { "channel": "Zoom" } }
```

`?labels=channel:name` asks for a label from another field of the related table, for that response. A `user` or audit field carries the account's name, or its email.

:::details When a label is missing

- A label is left out when you may not read its field in the related table; the key stands alone.
- A pair naming a field that is not a link, or a column the related table lacks, is ignored.
- An account id that names no account shows the id.

:::

## Related rows in one read

`expand` embeds the linked records under `_expanded`: one record (or `null`) for a link to one, a list of at most 100 for a link to many. The single-record read takes it too.

```
GET /api/tables/orders/records?expand=customer,lines
```

```
{ "id": "7", "fields": { "customer": "3" }, "_expanded": { "customer": { "id": "3", "fields": { "name": "Atelier Nord" } } } }
```

:::details `expand` limits

- At most 10 fields; more is refused with `400`.
- One level deep: embedded records keep their own links as keys. `fields` trims the record, not the expansion.
- At most 1,000 records from one related table through links to many; later lists are cut, while `fields` still lists every id.
- Each embedded record follows its own table's permissions. A row you may not read is left out; a link into a table you may not read is ignored, as is a name that is not a link.
- A trashed related record is never embedded. A relationship you may read only through a record grant or a read password may be left out.
- The view records route does not take `expand`; use the list route with `?view=`.

:::

## Filtering

The shortcut is one equality:

```
GET /api/tables/tasks/records?filter=status:active
```

Anything richer is a JSON object whose top level is an `and` list of `{ field, operator, value }` conditions:

```
GET /api/tables/tasks/records?filter={"and":[{"field":"status","operator":"in","value":["todo","in_progress"]}]}
```

The operators are `equals`, `notEquals`, `greaterThan`, `lessThan`, `greaterThanOrEqual`, `lessThanOrEqual`, `contains`, `startsWith`, `endsWith`, `isNull`, `isNotNull`, `isEmpty`, `isNotEmpty`, `isTrue`, `isFalse`, `in`, `notIn` and `between`.

A `value` can be a relative date (`$today`, `$today+7d`, `$today-2w`, `$startOfMonth`, `$startOfNextMonth`) or, on a `datetime`, an instant (`$now`, `$now-1h`, `$now+30m`, `$now-7d`).

:::details Filter refusals and surprises

- A flat object (`{"status":"active"}`), a lone condition, a bare array or a top-level `or` is refused with `400`. Use the shortcut or the `and` list.
- An unknown operator is refused with `400` listing the supported ones.
- `between` takes `[low, high]`, both ends included, on a number or a date.
- `isEmpty` matches NULL, empty text, an empty list or an empty object; it takes no `value`.
- `isTrue` and `isFalse` take a checkbox, a boolean formula or a lookup of a checkbox; elsewhere they answer `400`.
- A value its field cannot hold, or `contains`/`startsWith`/`endsWith` on a number, answers `400` naming the field.
- On a checkbox, `true`, `1`, `"t"` mean ticked and `false`, `0`, `"f"` unticked, in the shortcut too.
- `contains`, `startsWith` and `endsWith` ignore case and read `%` and `_` literally. `equals` is case-sensitive.
- `in` and `notIn` both skip records with no value. A `null` in the list matches nothing.
- A token outside the lists above (`$today+1m`, `$now-1y`) answers `400`. `$now` is rounded down to the minute, once per request.
- On a link, `equals` and `in` take a record id, `contains` matches the linked record's display value, and `notEquals` leaves out rows linked to the id. On many-to-many, any link matches. There is no "linked to every one" operator.
- A many-to-many link to a row or table you may not read counts as no link.
- `filterByFormula` accepts `AND(…)` over `{field}` compared with `=`, `!=`, `<`, `<=`, `>` and `>=`.

:::

## The records a link offers

`offeredFor=<table>.<field>` lists the records a link with a `selection` offers you, the same ones a write of the link accepts. `values` holds what the form has typed so far, and `recordId` the record being edited.

```
GET /api/tables/contacts/records?offeredFor=deals.contact&recordId=42&values={"company":7}
```

:::details When `offeredFor` answers `404` or `400`

- `404`, one body for all: a table you may not read, a field that is no such link, a link without a `selection` or one you may not write, a `recordId` you may not read.
- `values` that are not a JSON object answer `400`.
- A selection value found in neither `values` nor the record is blank, and a condition on it matches nothing.

:::

## Searching

`q` matches case-insensitively across the whole table, and `total` counts the matches. It combines with `filter`.

```
GET /api/tables/contacts/records?q=zinc
```

It reads text-shaped fields: text, long text, rich text, email, URL, phone, single-select, status, code and barcode. When the table declares `fullTextSearch`, `q` searches those fields by word instead; see **Full-Text Search**.

:::details Filter, sort and search on hidden fields

- A filter or sort on a field you may not read, or one the table lacks, answers the same `404`.
- `q` searches only the fields you may read. A table with none matches nothing.
- Numbers, dates, booleans and computed fields are not searched.
- A list over the page size range is checked after the read gate: a caller who may not read the table gets `404`, never `400`.

:::

## Every parameter the list reads

<!-- sovrium:options listRecordsQuerySchema -->
