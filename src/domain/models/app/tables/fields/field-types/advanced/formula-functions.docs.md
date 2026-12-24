# Formula Functions and Engines

> Which formula functions work on SQLite and PostgreSQL, the date functions that answer the same on both, and how a formula reads the clock.

Use when the person asks: "how many days between order and delivery?", "remind three days after the due date", "the week number of each delivery", "the formula works locally but not on the server".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
- { id: 1, name: ordered_on, type: date }
- { id: 2, name: delivered_on, type: date }
- { id: 3, name: due_on, type: date }
- {
    id: 4,
    name: lead_days,
    type: formula,
    formula: 'days_between(delivered_on, ordered_on)',
    resultType: integer,
  }
- { id: 5, name: reminder_on, type: formula, formula: 'add_days(due_on, 3)', resultType: date }
- {
    id: 6,
    name: delivery_week,
    type: formula,
    formula: "date_part_utc('week', delivered_on)",
    resultType: integer,
  }
```

## Constraints

- SQLite, the default engine, lacks some PostgreSQL functions: use the portable subset, such as `CAST(… AS TEXT)` instead of `::text`.
- Portable: `IF(cond, then[, else])` (blank with no `else`), `GREATEST`, `LEAST`, `strpos` (1-based, 0 when absent), `chr`, `LPAD(text, length[, fill])` (pads with a space by default, cuts a longer text, in characters), `power`, `sqrt`, `ceil`, `floor`, `mod`, `exp`, `ln`, `log`, `sign`, `trunc`, and `YEAR` to `SECOND` (one part of a date, in UTC).
- On SQLite, a call to `to_char`, `date_trunc`, `extract`, `regexp_replace`, `array_length`, `initcap`, `string_to_array`, `array_to_string` or `date_add` stops `start`, naming the function and engine. `sovrium validate` does not catch it: test on the engine you deploy on.
- That list is what has been measured; another missing function, such as `repeat`, fails at the first query.
- Refused on both engines: `date_diff` and `date_sub` (use `days_between(a, b)` and `add_days(d, -n)`); `COUNTA` and `COUNTALL` (a `rollup` field's); `flatten`.
- `days_between(a, b)`: calendar days from `b` to `a`, on UTC days; negative when `a` is earlier, blank when either is blank. Weeks: divide by 7.
- `add_days(d, n)`: the UTC day of `d` moved by `n` days. Weeks: `add_days(d, n * 7)`.
- `date_part_utc(part, x)`: `'year'`, `'month'`, `'day'`, `'hour'`, `'minute'`, `'second'`, `'dow'` (0 for Sunday), `'week'` (ISO 8601, 1 to 53) or `'isoyear'`. `YEAR(x)` is `date_part_utc('year', x)`. Any other `part` stops the start, listing the valid ones.
- No shift or difference by months or years: moving 31 January by a month has no answer both engines share.
- A datetime read as text differs: PostgreSQL writes UTC (`2026-10-05 14:30:00+00`), SQLite keeps the text written. Take the day (`SUBSTR(CAST(starts_at AS TEXT), 1, 10)`) of a UTC datetime, or use the functions above.

## Constraints on the clock

- A formula over plain fields reading `CURRENT_DATE` or `CURRENT_TIMESTAMP` holds the value of the row's last save; `sovrium validate` names it. A formula reading a `lookup`, `rollup` or `count` follows the clock.
- `CURRENT_DATE` is the database's UTC day. With `SOVRIUM_TIMEZONE` set, it can differ from a filter's `$today` around midnight.
- Dates read as text, the clock, `created-at`, `updated-at` and date formulas are computed in UTC on both engines, whatever the database server's time zone.

## Prove it live

An order placed `2026-10-01` and delivered `2026-10-05` answers `"lead_days": 4` on SQLite and PostgreSQL alike.
