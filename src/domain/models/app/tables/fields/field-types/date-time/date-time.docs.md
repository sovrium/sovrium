# Date & Time Fields

> The seven date and time field types, and the `date` field that stores a calendar day.

Use when the person asks: "add a due date to invoices", "record the day each order was filed", "show the weekday next to the date", "fill today's date on new records".

## Operation

`add_field` with `kind: date` (a `date`) or `date-and-time` (a `datetime`):

```bash
sovrium op add_field --json '{"entity": "Invoices", "name": "Due date", "kind": "date"}'
```

`time` and `duration` have no operation yet: edit the config.

## Config

```yaml
- { id: 1, name: due_on, type: date }
- { id: 2, name: starts_on, type: date, weekday: short } # "Thu 24 Sept 2026"; long: "Thursday, 24 September 2026"
- { id: 3, name: filed_on, type: date, default: today } # the day the record is created
```

<!-- sovrium:options DateFieldSchema -->

### The seven types

| Type                                     | Stores                                  | Article                        |
| ---------------------------------------- | --------------------------------------- | ------------------------------ |
| `date`                                   | a calendar day                          | this one                       |
| `datetime`                               | a moment, stored in UTC                 | **Date-and-Time Values**       |
| `time`                                   | a time of day without a date            | **Times of Day and Durations** |
| `duration`                               | an elapsed time, in seconds             | **Times of Day and Durations** |
| `created-at`, `updated-at`, `deleted-at` | the dates Sovrium keeps on every record | **Audit Timestamps**           |

## Constraints

- A `date` reads as `YYYY-MM-DD` everywhere: records, lists, exports, groups, automations and webhooks. Every reader sees the same day, in the page's language, whatever their time zone.
- An empty or blank string written to a date, datetime or time stores no value.
- `default: today` (or `now`) files a new record on the day it is created in the operator timezone (`SOVRIUM_TIMEZONE`), or in the field's own `timeZone`. A value written with a time is stored as its day in that same zone.
- Accepted: `YYYY-MM-DD`, an ISO instant, a day in the field's own `format` or `dateFormat` (`9/24/2026` under `dateFormat: US`), a month name (`Sep 24 2026`), or `20260924` as text.
- Refused with `400` naming the field, nothing stored: text or a number naming no single day, a boolean, an object or a list.
- Refused: a day and month in numbers but in no order the field declares (`03/04/2026` with no format). Declare `dateFormat: US` or `European` to import them.
- Refused: a clock time that does not exist (`T24:00`, `T25:61`, a sixtieth second) or the year `0000`. Write the day alone, or a real time.
- An instant at exactly midnight UTC (`2026-09-24T00:00:00Z`, what JavaScript writes for a day) is stored as that day. Any other instant becomes its day in the field's `timeZone`, else the operator timezone. A time with no zone (`2026-09-24 21:00`) is stored as the day it is written on.
- On SQLite, a date an older version stored with a time becomes its UTC day at the next start, the day it was already shown as. Spellings the start does not read (`+0200`, a lowercase `t`, more than three fraction digits, a no-break space) and refused values (`2026-02-30 10:00`) stay as stored until a write sends that field again.

## Prove it live

`sovrium validate app.yaml` passes, then a new record shows "Filed on" set to today, and `GET /api/tables/invoices/records/1` answers `"due_on": "2026-09-24"`.
