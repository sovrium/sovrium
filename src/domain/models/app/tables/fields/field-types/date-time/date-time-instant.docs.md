# Date-and-Time Values

> The `datetime` field: a moment stored in UTC and shown in a chosen time zone and format.

Use when the person asks: "record when each appointment starts", "show times in Paris time", "use the 24-hour clock", "each visitor sees their own local time".

## Operation

`add_field` with `kind: date-and-time`:

```bash
sovrium op add_field --json '{"entity": "Appointments", "name": "Starts at", "kind": "date-and-time"}'
```

The display options (`timeZone`, `dateFormat`, `timeFormat`, `format`) have no operation yet: edit the config.

## Config

```yaml
- {
    id: 1,
    name: starts_at,
    type: datetime,
    timeZone: Europe/Paris,
    timeFormat: 24-hour,
    dateFormat: European,
  }
- { id: 2, name: logged_at, type: datetime, default: now } # the moment the record is created
```

<!-- sovrium:options DateTimeFieldSchema -->

## Constraints

- A `datetime` is stored as an instant and read back in UTC as ISO 8601 ending in `Z`.
- An offset is converted (`2026-03-01T10:00:00+05:00` is `2026-03-01T05:00:00.000Z`). A clock with no zone is UTC, whatever the field's `timeZone` or the operator timezone.
- `24:00` is the next day's first moment; a day alone (`2026-03-01`) is its first moment.
- Spaces around the value, a space before the zone and a lowercase `t` or `z` are accepted. The value is kept to the millisecond: further digits are dropped, never rounded.
- Refused with `400` naming the field (`Field 'arrived_at' must be a date and time, such as 2026-09-25T14:30:00Z`), nothing stored: an hour past 23, a minute or second past 59, a day its month does not have (`2026-02-30` never moves to March), the year `0000`, a word such as `next tuesday`, a number, a boolean, an object or a list. Every write, an automation's and a seed file's included.
- On SQLite, the next start rewrites a value an older version stored in another form as its UTC instant. Spellings it does not read (`+0200`, a lowercase `t`, more than three fraction digits) and values naming no real moment stay as stored until a write sends that field again.

## Constraints on display and defaults

- On a page with no format of its own, `dateFormat` writes the date (`20/11/2026` under `European`), `timeFormat` the clock (`13:00` under `24-hour`), and a `format` such as `d MMMM yyyy, HH:mm` replaces both. `weekday: short` or `long` adds the day of the week.
- `timeZone: local` shows each reader their own time. Text that cannot carry the browser's markup reads in the operator timezone instead: `meta.title`, `meta.description`, attributes, link addresses, confirm text and HTML in `content`.
- `default: today` starts a new record at midnight of its creation day in the field's `timeZone` (or its older `timezone`), else the operator timezone; `now` is the moment of creation.
- A default written in the field's own `format` or `dateFormat` (`15/03/2026` under `DD/MM/YYYY`) is stored as that date. Any other default is kept as written, and `sovrium validate` and the start warn, naming table, field and value.
- A `timeZone` that is not a known IANA zone is shown and grouped in UTC; `sovrium validate` warns, and the config still loads.
- `CAST(<datetime> AS DATE)` in a formula reads the UTC day.

## Prove it live

Writing `2026-03-01T10:00:00+05:00` to "Starts at" answers `"starts_at": "2026-03-01T05:00:00.000Z"`; the page shows `01/03/2026 06:00` in Paris time.
