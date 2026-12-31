# Filtering Records

> The filter grammar of the records list: the shortcut, the `and` list of conditions, the operators and relative dates, and the shapes it refuses.

Use when the person asks: "only active tasks from the API", "invoices due in the next 7 days", "contacts whose company is 7", "records created in the last hour".

## Operation

`GET /api/tables/:tableId/records?filter=…`. The shortcut is one equality, `?filter=status:active`. Anything richer is a JSON object whose top level is an `and` list of `{ field, operator, value }`:

```bash
curl -b cookies.txt -G http://localhost:3000/api/tables/tasks/records \
  --data-urlencode 'filter={"and":[{"field":"status","operator":"in","value":["todo","in_progress"]},{"field":"due_on","operator":"lessThanOrEqual","value":"$today+7d"}]}'
```

## Constraints on operators and values

- Operators: `equals`, `notEquals`, `greaterThan`, `lessThan`, `greaterThanOrEqual`, `lessThanOrEqual`, `contains`, `startsWith`, `endsWith`, `isNull`, `isNotNull`, `isEmpty`, `isNotEmpty`, `isTrue`, `isFalse`, `in`, `notIn`, `between`.
- Relative dates: `$today`, `$today+7d`, `$today-2w`, `$startOfMonth`, `$startOfNextMonth`; on a `datetime`, instants `$now`, `$now-1h`, `$now+30m`, `$now-7d`. Another token (`$today+1m`, `$now-1y`) answers `400`. `$now` is rounded down to the minute, once per request.
- `between` takes `[low, high]`, both ends included, on a number or a date. `isEmpty` matches NULL, empty text, an empty list or an empty object; it takes no `value`.
- `isTrue` and `isFalse` take a checkbox, a boolean formula or a lookup of a checkbox; elsewhere `400`. On a checkbox, `true`, `1`, `"t"` mean ticked and `false`, `0`, `"f"` unticked, in the shortcut too.
- `contains`, `startsWith` and `endsWith` ignore case and read `%` and `_` literally. `equals` is case-sensitive.
- On a multi-select, a multi-person `user` or a many-to-many link, `equals` and `in` keep records holding at least one of the values, `notEquals` and `notIn` those holding none of them. All four skip records with no value. A `null` in the list matches nothing.
- On a link, `equals` and `in` take a record id, `contains` matches the linked record's display value, and `notEquals` leaves out rows linked to the id. On many-to-many, any link matches, and `notEquals` and `notIn` also keep a record with no link; there is no "linked to every one" operator. A link to a row or table you may not read counts as no link.
- On a one-to-many link, `isEmpty` keeps the records nothing is linked to, `isNotEmpty` those with at least one. Linked rows in the trash, or that you may not read, do not count.
- `filterByFormula` accepts `AND(…)` over `{field}` compared with `=`, `!=`, `<`, `<=`, `>` and `>=`.

## Constraints on refusals

- A flat object (`{"status":"active"}`), a lone condition, a bare array or a top-level `or` is refused with `400`. Use the shortcut or the `and` list.
- An unknown operator answers `400` listing the supported ones.
- A value its field cannot hold, or `contains`/`startsWith`/`endsWith` on a number, answers `400` naming the field.
- A filter on a field you may not read, or one the table lacks, answers the same `404`.
- `filter` holds at most 8,192 characters, 100 conditions at every depth, groups 3 levels below the top `and` list, lists of 500 values, values of 1,000 characters; over a limit, `400` naming it.

## Prove it live

`?filter={"status":"active"}` answers `400`; `?filter=status:active` answers only the active rows, and `pagination.total` counts them.
