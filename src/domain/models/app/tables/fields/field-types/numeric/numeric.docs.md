# Number Fields

> The numeric field types: integer, decimal (also spelled number), currency, percentage, rating and progress.

Seven field types store numbers. Each also takes the base field properties every type shares.

| Type         | Stores                                             |
| ------------ | -------------------------------------------------- |
| `integer`    | Whole numbers with optional min/max range.         |
| `decimal`    | Fixed-precision decimals (1–10 decimal places).    |
| `number`     | An alias of `decimal`, read as a JSON number.      |
| `currency`   | Monetary values with ISO 4217 code and formatting. |
| `percentage` | Percentage values, displayed with `%`.             |
| `rating`     | Star/icon rating with a configurable maximum.      |
| `progress`   | A 0–100 progress bar with an optional colour.      |

## `integer`

Whole numbers, with no decimal places.

```yaml
- { id: 1, name: quantity, type: integer, required: true, min: 0, max: 9999 }
```

:::details When a fraction is written

- `integer`, `rating` and `progress` take a whole number, or its text (`"7"`), on every write.
- A fraction is refused with `400` naming the field, and nothing is written. That holds for the API, batches, upserts, imports, forms, automations and seeds.
- A row an earlier version stored with a fraction keeps it, and its other fields stay editable.

:::

<!-- sovrium:options IntegerFieldSchema -->

## `decimal`

`precision` is the number of decimal places kept. A value is rounded to it on write.

```yaml
- { id: 2, name: weight_kg, type: decimal, precision: 3 }
```

<!-- sovrium:options DecimalFieldSchema -->

### `number`

`number` is an alias of `decimal`, with the same options, storage and behaviour. The records API returns it as a JSON number, while a `decimal` is a string that keeps every digit. Use `decimal` when precision beyond a JavaScript number matters.

```yaml
- { id: 7, name: height_m, type: number, precision: 2, min: 0 }
```

## `currency`

A currency field carries its ISO 4217 code, so every amount says what it is denominated in.

```yaml
- { id: 3, name: total, type: currency, currency: EUR, precision: 2 }
```

Amounts are grouped by thousands, even at `precision: 0`, so a whole-euro field reads `€48,500`. On a page, the separator and the symbol's place follow the page language: `48 500 €` on a French page.

`thousandsSeparator` (`none` included) overrides the separator only: `space` reads `9 600 €` in French and `€9 600` in English. `symbolPosition` places the symbol on every page. The records API groups with a comma unless a separator is declared.

The same rule holds on every surface that prints an amount (grid, kanban card, KPI) and for a formula with `format: currency`.

<!-- sovrium:options CurrencyFieldSchema -->

## `percentage`

A percentage, displayed with a `%` suffix.

```yaml
- { id: 4, name: margin, type: percentage, precision: 1 }
```

<!-- sovrium:options PercentageFieldSchema -->

## `rating`

A star or icon rating out of `max`, stored as an integer.

```yaml
- { id: 5, name: satisfaction, type: rating, max: 5 }
```

<!-- sovrium:options RatingFieldSchema -->

## `progress`

A 0–100 completion value, drawn as a bar.

```yaml
- { id: 6, name: completion, type: progress, color: '#6b7f5e' }
```

<!-- sovrium:options ProgressFieldSchema -->
