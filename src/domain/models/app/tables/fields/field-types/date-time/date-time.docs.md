# Date & Time Fields

> The seven date and time field types: date, datetime, time, duration, and the system audit timestamps created-at, updated-at and deleted-at.

Seven field types store dates, times, durations and the audit timestamps Sovrium keeps on every record.

```yaml
- { id: 1, name: due_date, type: date }
- { id: 2, name: starts_at, type: datetime }
```

| Type         | Stores                                                    |
| ------------ | --------------------------------------------------------- |
| `date`       | A calendar date, with optional time component.            |
| `datetime`   | A date plus time, timezone-aware.                         |
| `time`       | A time of day without a date.                             |
| `duration`   | An elapsed-time / work-hours value, stored in seconds.    |
| `created-at` | System-set timestamp captured when a record is created.   |
| `updated-at` | System-updated timestamp refreshed on every modification. |
| `deleted-at` | Soft-delete timestamp; `NULL` means the record is active. |

An empty or blank string written to a date, datetime or time stores no value.

## `date`

A calendar day, read as `YYYY-MM-DD` everywhere: records, lists, exports, groups, automations and webhooks. Every reader sees the same day, in the page's language, whatever their time zone.

`weekday: short` adds the day of the week ("Thu 24 Sept 2026"); `weekday: long` writes both out ("Thursday, 24 September 2026"). A `datetime` takes the same key.

```yaml
- { id: 3, name: starts_on, type: date, weekday: short }
```

<!-- sovrium:options DateFieldSchema -->

## `datetime`

A date and time stored as an instant, read back in UTC as ISO 8601 ending in `Z`. A value with no zone is taken as UTC.

```yaml
- id: 2
  name: starts_at
  type: datetime
  timeZone: Europe/Paris
  timeFormat: 24-hour
  dateFormat: European
```

Where a page shows the value without its own format, it follows the field: `dateFormat` writes the date (`20/11/2026` under `European`), `timeFormat` the clock (`13:00` under `24-hour`), and a `format` pattern such as `d MMMM yyyy, HH:mm` replaces both. `timeZone: local` shows each reader their own time.

`default: now` (or `$now`) stamps the moment a row is written, and `default: today` (or `$today`) its day.

<!-- sovrium:options DateTimeFieldSchema -->

:::details When a datetime does not read as expected

- With `timeZone: local`, text that cannot carry the browser's markup reads in the operator timezone: `meta.title`, `meta.description`, attributes, link addresses, confirm text and HTML you write in `content`.
- A default written in the field's own `format` or `dateFormat` (`15/03/2026` under `DD/MM/YYYY`) is stored as that date. Any other default is kept as written, and `sovrium validate` and the start warn, naming the table, field and value.
- `CAST(<datetime> AS DATE)` in a formula reads the UTC day.
- A `timeZone` that is not a known IANA zone is shown and grouped in UTC. `sovrium validate` warns, naming the table, the field and the zone; the config still loads.

:::

## `time`

A time of day with no date, such as an opening hour. It reads back as `HH:MM:SS`: `8:05` reads `08:05:00`.

```yaml
- { id: 3, name: opens_at, type: time }
```

<!-- sovrium:options TimeFieldSchema -->

## `duration`

An elapsed time, stored in seconds, so a rollup can sum it and a filter compare it. Write whole seconds or clock text: `1:30` is 5400 seconds, `0:45:30` is 2730.

```yaml
- { id: 4, name: work_hours, type: duration, format: h:mm }
```

<!-- sovrium:options DurationFieldSchema -->

:::details When a duration is refused

- Two-part text always reads as hours and minutes, whatever the display format.
- Minutes and seconds run `00` to `59`. Other text, or a fraction of a second, answers `400` naming the field, on every write and in a seed file.
- On SQLite, a duration an older version stored as clock text becomes seconds at the next start; other stored text reads back as that text.

:::

## System audit timestamps

Every table already carries `created_at`, `updated_at` and `deleted_at`, filled by Sovrium. Soft delete works on every table without declaring anything (see **Records: Soft Delete and Restore**).

Declare one only to reach it from the rest of the config: a grid column, a form, a field permission. Do not send a value for one.

```yaml
- { id: 5, name: created_at, type: created-at }
- { id: 6, name: updated_at, type: updated-at }
- { id: 7, name: deleted_at, type: deleted-at }
```

They take the display options of `datetime` (`timeZone`, `dateFormat`, `timeFormat`, `weekday`, `format`), with the same meaning. The stored instant and the API answer do not change.

```yaml
- { id: 5, name: created_at, type: created-at, timeZone: Europe/Paris, dateFormat: European }
```

<!-- sovrium:options CreatedAtFieldSchema -->

<!-- sovrium:options UpdatedAtFieldSchema -->

<!-- sovrium:options DeletedAtFieldSchema -->

:::details Why my `archived_at` column stays empty

Sovrium matches these fields by name, not type. `{ name: archived_at, type: deleted-at }` replaces nothing: the table keeps its own `deleted_at`, which deletes and restores keep using, and `archived_at` is never written. Name them exactly `created_at`, `updated_at` and `deleted_at`.

:::

:::details What happens to a value you send

- A create, update, batch, import or upsert naming a `created-at`, `updated-at` or `deleted-at` field answers `400` (`Cannot write to readonly field '<name>'`) and writes nothing. This holds whatever the field's name, whether or not the table declares it, and for every caller, admins included.
- A field you may neither read nor write answers as any other field closed to you.
- Trash and restore records through the delete and restore routes (see **Records: Soft Delete and Restore**).
- To keep creation dates from another system, put them in the app's seed files: `sovrium seed` writes the `created_at` each row gives.

:::
