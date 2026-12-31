# Number Fields

> The numeric field types: integer, decimal (also spelled number), currency, percentage, rating and progress.

Use when the person asks: "add a price to products", "track the quantity in stock", "let clients rate us out of 5", "show how far each project is", "record the margin as a percentage".

## Operation

`add_field` with `kind` `number` (written as `decimal`), `money` (`currency`, in the app's currency, else EUR) or `percent` (`percentage`):

```bash
sovrium op add_field --json '{"entity": "Products", "name": "Price", "kind": "money"}'
```

No operation adds `integer`, `rating` or `progress`: edit the config below.

## Config

```yaml
- { id: 1, name: quantity, type: integer, min: 0, max: 9999 }
- { id: 2, name: weight_kg, type: decimal, precision: 3 } # 3 decimal places
- { id: 3, name: height_m, type: number, precision: 2 } # a decimal, read as a JSON number
- { id: 4, name: total, type: currency, currency: EUR, precision: 2 }
- { id: 5, name: margin, type: percentage, precision: 1 } # shown with %
- { id: 6, name: satisfaction, type: rating, max: 5 } # stars out of max
- { id: 7, name: completion, type: progress, color: '#6b7f5e' } # 0 to 100, a bar
```

### `integer`

<!-- sovrium:options IntegerFieldSchema -->

### `decimal` and `number`

<!-- sovrium:options DecimalFieldSchema -->

### `currency`

<!-- sovrium:options CurrencyFieldSchema -->

### `percentage`

<!-- sovrium:options PercentageFieldSchema -->

### `rating`

<!-- sovrium:options RatingFieldSchema -->

### `progress`

<!-- sovrium:options ProgressFieldSchema -->

## Constraints

- `integer`, `rating` and `progress` take a whole number, or its text (`"7"`), on every write.
- Refused: a fraction in those three, with `400` naming the field; nothing is written, by any road (API, batch, import, form, automation, seed).
- A row an earlier version stored with a fraction keeps it; its other fields stay editable.
- `decimal` keeps `precision` places (1 to 10) and rounds to it on write.
- `number` has the options, storage and behaviour of `decimal`. The records API returns a `number` as a JSON number and a `decimal` as a string that keeps every digit: use `decimal` when precision beyond a JavaScript number matters.
- On a page, a `decimal`, a `number` and a formula or rollup that computes one take the decimal mark of the page's language: `1,25` in French. The records API answers a point.
- `currency` groups thousands even at `precision: 0`: `€48,500`. On a page the separator and the symbol's place follow its language: `48 500 €` in French. The grid, a kanban card, a KPI and a `format: currency` formula print it alike.
- `thousandsSeparator` (`none` included) overrides the separator only: `space` reads `9 600 €` in French and `€9 600` in English. `symbolPosition` places the symbol on every page.
- The records API groups an amount with a comma unless a separator is declared.

## Constraints on whole numbers past 2,147,483,647

On PostgreSQL an `integer` stops at 2,147,483,647 (past it, `400`); SQLite does not. For whole numbers up to 9,007,199,254,740,991, store it in a domain over `bigint` (read, written, filtered and sorted as numbers):

```yaml
tables:
  - name: files
    fields: [{ id: 1, name: size_bytes, type: integer }]
postgres:
  types: [{ name: byte_count, kind: domain, base: bigint }]
  columns: { files.size_bytes: byte_count }
```

- An existing column is converted at the next start or `sovrium migrate`, keeping every value; the table is rewritten and locked meanwhile. Back up, stop the app, run `sovrium migrate`, then start.
- `sovrium migrate --check` does not preview it.
- Refused: SQL adding the field to a date, or passing it where PostgreSQL takes a 32-bit number (`operator does not exist: date + byte_count`). The migration rolls back whole: cast it (`due + days::integer`).

## Prove it live

`sovrium validate app.yaml` passes, then the record form shows "Price" as an amount and saving `12.5` in "Quantity" answers `400`.
