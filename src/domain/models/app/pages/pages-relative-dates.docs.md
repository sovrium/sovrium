# Relative Dates

> Filter on a day or an instant relative to the request (`$today`, `$startOfMonth`, `$now-1h`), so a view of what is due or what just happened stays right on the day it is read.

Use when the person asks: "show what is due in the next two weeks", "invoices of this month", "checks from the last hour", "overdue tasks".

## Operation

`add_page`, `add_summary` and `add_automation` take a day in the words the person uses, in an `if` condition on a date, worked out by a formula or not:

```bash
sovrium op add_page --json '{"pattern": "list", "entity": "Tasks", "if": [{"detail": "Due on", "is": "equal-to", "value": "next 14 days"}]}'
```

- Read: `today`, `yesterday`, `in 2 days`, `30 days ago`, `next 7 days`, `last 7 days`, `this month`, a date as `2026-01-31`, and the same in French. A week counts 7 days and a month 30; the answer says the days counted.
- Refused: any other wording, with these ways to say a day.

## Config

```yaml
tables:
  - name: tasks
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: due_on, type: date },
        { id: 3, name: checked_at, type: datetime },
      ]
pages:
  - name: due-soon
    path: /due-soon
    components:
      - type: table
        dataSource:
          table: tasks
          filter:
            - { field: due_on, operator: gte, value: $today }
            - { field: due_on, operator: lte, value: $today+14d } # the next two weeks
  - name: last-hour
    path: /last-hour
    components:
      - type: table
        dataSource: { table: tasks, filter: [{ field: checked_at, operator: gte, value: $now-1h }] }
```

## Constraints

- Days: `$today`, `$today+Nd`, `$today-Nd`; weeks: `$today+Nw`, `$today-Nw`; months: `$startOfMonth`, `$startOfNextMonth`.
- Each day token resolves per request in the instance's time zone: the environment variable `SOVRIUM_TIMEZONE`, else UTC. Compared with a date-time field, a day starts at that zone's midnight.
- `$today` on a looked-up date and time follows the app's time zone, as on the field it reads.
- Instants, on a `datetime` field: `$now` and `$now±N` with `m` minutes, `h` hours, `d` days or `w` weeks. `$now-24h` reaches back a day to the minute; `$today-1d` reaches the start of yesterday.
- `$now` resolves to the minute, so the page changes at most once a minute, and does not depend on the zone.
- Refused at boot: `$today+1m` (months and years have no fixed length). Use `$startOfMonth` or `$startOfNextMonth`.
- Refused at boot, naming the tokens allowed: any other value starting with `$today`, `$startOf` or `$now` (`$now-1y`, `$now-90s`).
- The same tokens work in a `visibility.data` gate's filter, the records API `filter` parameter, a table view's `filters`, and the `filters` of a count, rollup or lookup field. A value outside the grammar is refused there too.
- They work in the `filter` of an automation's record step and the `condition` of a record trigger as well. There, a value outside the grammar is compared as plain text, and `sovrium start` and `sovrium validate` print a warning.
- In a view, tokens resolve each time its rows are read. A record automation watching the view reads the date when the record is written: a record entering the view only because days pass starts nothing.
- A filter bar's conditions read from the page address resolve these tokens too; any other `$` value in the address is ignored.
- For a window the reader picks from a selector, use the page's `window` and filter on `$window.start` (**Page References**).

## Prove it live

`/due-soon` lists tasks due from today to 14 days ahead; tomorrow, without any edit, it starts a day later.
