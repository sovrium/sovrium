# Times of Day and Durations

> The `time` field for an hour of the day with no date, and the `duration` field for an elapsed time stored in seconds.

Use when the person asks: "add the opening hour of each shop", "log how long each job took", "total the hours worked this month", "record a start time without a date".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
- { id: 1, name: opens_at, type: time } # 8:05 reads 08:05:00
- { id: 2, name: work_hours, type: duration, format: h:mm } # 1:30 is 5400 seconds
```

### `time`

<!-- sovrium:options TimeFieldSchema -->

### `duration`

<!-- sovrium:options DurationFieldSchema -->

## Constraints

- A `time` is stored as `HH:MM:SS`, with a fraction to the millisecond. `24:00` is the end of the day. An empty string stores no value.
- Refused by `time` with `400` naming the field (`Field 'opens_at' must be a time of day, such as 14:30`): an hour past 23, a minute or second past 59, a word, a zone or offset, digits alone such as `1030`, a number or a boolean.
- On SQLite, a time an older version stored as typed is rewritten at the next start as a write would store it (`8:05` as `08:05:00`). One naming no time of day, carrying a zone, or with a no-break space or form feed around it stays as stored until a write sends that field again.
- A `duration` is stored in seconds, so a rollup can sum it and a filter compare it. Write whole seconds or clock text: `1:30` is 5400 seconds, `0:45:30` is 2730.
- Two-part text always reads as hours and minutes, whatever the display `format`.
- Minutes and seconds run `00` to `59`. Refused with `400` naming the field: other text, or a fraction of a second, on every write and in a seed file.
- On SQLite, a duration an older version stored as clock text becomes seconds at the next start; other stored text reads back as that text.

## Prove it live

Writing `1:30` to "Work hours" stores `5400`; writing `1:75` answers `400` naming `work_hours`.
