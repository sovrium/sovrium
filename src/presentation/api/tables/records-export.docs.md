# Records Export and Clipboard

> Download a table as a CSV or JSON file that re-imports cleanly, and copy or paste rows between a grid and a spreadsheet.

Use when the person asks: "export my contacts to CSV", "download these three orders as JSON", "paste rows from Excel into the table", "copy the selected rows to a spreadsheet".

## Operation

No operation ships for this yet: `GET /api/tables/:tableId/export` streams a file named `<table>-<YYYY-MM-DD>`. Clipboard paste and copy work in every grid with no configuration.

```bash
curl -b cookies.txt -OJ "http://localhost:3000/api/tables/contacts/export?format=csv&fields=id,name,status"
curl -b cookies.txt -OJ "http://localhost:3000/api/tables/orders/export?format=json&recordIds=1,2,3"
```

## Constraints on parameters

- `format`: `csv`, the default, or `json`. `fields`: comma-separated columns, written in the order named; omitted means every readable column, and it may also name `id`, `createdAt` and `updatedAt`.
- `filterField` and `filterValue`: one field that must equal one value. For anything richer, list the records first and pass their ids as `recordIds`.
- `organization`: in an app serving several customer organisations, an administrator reading them all keeps the file to one by its id, or to the erased ones with `erased`. Ignored for anyone else.
- `recordIds` names at most 500 records in 8,192 characters, `filterValue` holds 1,000 characters and `filterField` 256. Over a limit, `400` naming it.
- A table you may not read, or whose list admits you no row, answers `404`.

## Constraints on the file

- Values are raw, so a file re-imports cleanly: a currency exports `1250.5`, not a formatted amount. Columns are headed by field name, never label.
- In CSV, a text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'` so a spreadsheet reads it as text. Numbers never do.
- In CSV, a link to one or several records with a `displayField` exports their names, or the key when you may not read that name; JSON keeps the ids. A translatable field becomes one column per language (`name.en`, `name.fr`); JSON keeps the map.
- For an administrator reading the records of every customer organisation, the column `organization` holds each one's name, empty once it is erased.
- An attachment exports its storage key, not a URL.
- A column you may not read is absent, header included, even when `fields` names it. With no readable field, you still get `id,createdAt,updatedAt` per row.

## Constraints on the clipboard

- Paste rows: tab-separated data from a spreadsheet, shown on a mapping preview, then written as one batch create: all or nothing.
- Copy rows: the selected rows' visible columns, as tab-separated values, read through the list endpoint.

## Prove it live

The first `curl` saves `contacts-<today>.csv` whose header is `id,name,status`; a column you may not read is missing from it.
