# Formula Functions and Engines

> Which formula functions work on SQLite and PostgreSQL, the date functions that answer the same on both, and how a formula reads the clock.

SQLite, the default engine, lacks some PostgreSQL functions. Write formulas for both engines with the portable subset, such as `CAST(… AS TEXT)` instead of `::text`:

```yaml
- id: 4
  name: invoice_reference
  type: formula
  formula: "'INV-' || LPAD(CAST(invoice_number AS TEXT), 5, '0')"
  resultType: string
```

## Functions that work on both engines

`IF`, `GREATEST`, `LEAST`, `LPAD`, `strpos`, `chr`, the usual maths functions and `YEAR` to `SECOND` work on both.

:::details What the portable functions return

- `IF(cond, then[, else])` reads as `CASE`; with no `else`, it gives a blank.
- `strpos` gives a 1-based character position, 0 when absent.
- `LPAD(text, length[, fill])` pads a shorter text with the fill (a space by default) and cuts a longer one, counted in characters.
- `power`, `sqrt`, `ceil`, `floor`, `mod`, `exp`, `ln`, `log`, `sign` and `trunc` work on both.
- `YEAR`, `MONTH`, `DAY`, `HOUR`, `MINUTE` and `SECOND` read one part of a date in UTC.

:::

:::details When a function stops the start or is refused

- On SQLite, a call to a function it lacks stops `start`, naming the function and the engine: `to_char`, `date_trunc`, `extract`, `regexp_replace`, `array_length`, `initcap`, `string_to_array`, `array_to_string` and `date_add` (use `add_days`). `sovrium validate` does not catch it, so test on the engine you deploy on.
- This list is what has been measured. Another missing function, such as `repeat`, fails later, at the first query.
- On both engines, `date_diff` and `date_sub` are refused: use `days_between(a, b)` and `add_days(d, -n)`. `COUNTA` and `COUNTALL` belong to a `rollup` field, and `flatten` has nothing to flatten.

:::

## Dates that read the same on both engines

Three functions answer identically on both engines, in UTC:

```yaml
- {
    id: 7,
    name: lead_days,
    type: formula,
    formula: 'days_between(delivered_on, ordered_on)',
    resultType: integer,
  }
- { id: 8, name: reminder_on, type: formula, formula: 'add_days(due_on, 3)', resultType: date }
- {
    id: 9,
    name: delivery_week,
    type: formula,
    formula: "date_part_utc('week', delivered_on)",
    resultType: integer,
  }
```

:::details What the date functions return

- `days_between(a, b)`: calendar days from `b` to `a`, on UTC days. Negative when `a` is earlier, blank when either is blank. Weeks: divide by 7.
- `add_days(d, n)`: the UTC day of `d` moved by `n` days. The result is a day. Weeks: `add_days(d, n * 7)`.
- `date_part_utc(part, x)`: one part as a whole number. `part` is `'year'`, `'month'`, `'day'`, `'hour'`, `'minute'`, `'second'`, `'dow'` (0 for Sunday), `'week'` (ISO 8601, 1 to 53) or `'isoyear'` (the year that ISO week belongs to). `YEAR(x)` is `date_part_utc('year', x)`.

:::

:::details Date limits

- Any other `part` stops the start and lists the valid parts.
- There is no shift or difference by months or years: moving 31 January by a month has no answer both engines share.
- A datetime read as text is spelled differently: PostgreSQL writes UTC (`2026-10-05 14:30:00+00`), SQLite keeps the text written. For a label that reads the same, take the day (`SUBSTR(CAST(starts_at AS TEXT), 1, 10)`) of a UTC datetime, or use the functions above.

:::

## A formula that reads the clock

A formula over plain fields that reads `CURRENT_DATE` holds the date of the row's last save, and `sovrium validate` names it. A formula reading a `lookup`, `rollup` or `count` follows the clock.

:::details Time zones

- `CURRENT_TIMESTAMP` behaves like `CURRENT_DATE`: it moves only when the row is saved again.
- `CURRENT_DATE` is the database's UTC day. With `SOVRIUM_TIMEZONE` set, it can differ from a filter's `$today` for the hours around midnight.
- Dates read as text, the clock, `created-at` and `updated-at`, and date formulas are computed in UTC on both engines, whatever the database server's time zone.

:::
