# Relative Dates

> Filter on a day or an instant relative to the request (`$today`, `$startOfMonth`, `$now-1h`), so a view of what is due or what just happened stays right on the day it is read.

Put a relative token in a `dataSource` filter value, or in the filter of a `visibility.data` gate, and the page lists what is due this fortnight or what happened in the last hour, without anyone editing it.

## Relative days

`$today`, `$today+Nd` and `$today-Nd` count days, `$today+Nw` and `$today-Nw` count weeks. `$startOfMonth` and `$startOfNextMonth` anchor to months. Each resolves per request to a day of the instance's time zone: `SOVRIUM_TIMEZONE`, else UTC. Compared with a date-time field, a day starts at that zone's midnight.

```yaml
name: my-app
tables:
  - name: tasks
    fields:
      - { name: title, type: single-line-text }
      - { name: due_on, type: date }
pages:
  - name: due-soon
    path: /due-soon
    components:
      - type: table
        dataSource:
          table: tasks
          filter:
            - { field: due_on, operator: gte, value: $today }
            - { field: due_on, operator: lte, value: $today+14d }
```

The records API resolves the same tokens in its `filter` parameter.

## In a view's filters

The same tokens work in the `filters` of a table view, resolved each time the view's rows are read rather than on the day the view was declared. A record automation watching such a view for records entering it reads the date when the record is written: a record that comes into the view only because the days pass starts nothing. In a view, a value outside the grammar is warned about rather than refused, and matches no record; it will be refused from the next release. The same holds for the `filters` of a count, a rollup or a lookup field.

## Relative instants

On a `datetime` field, `$now` and `$now±N` count `m` minutes, `h` hours, `d` days or `w` weeks. `$now-24h` reaches back a day to the minute; `$today-1d` reaches the start of yesterday.

```yaml
name: my-app
tables:
  - name: checks
    fields:
      - { name: monitor, type: single-line-text }
      - { name: checked_at, type: datetime }
pages:
  - name: last-hour
    path: /last-hour
    components:
      - type: table
        dataSource:
          table: checks
          filter:
            - { field: checked_at, operator: gte, value: $now-1h }
```

`$now` resolves to the minute, so the page changes at most once a minute. `$now` tokens name an instant and do not depend on the zone. For a window the reader picks from a selector, use the page's `window` and filter on `$window.start`.

:::details When a token is refused or ignored

- Months and years have no fixed length, so `$today+1m` is refused at boot. Use `$startOfMonth` or `$startOfNextMonth`.
- Any other value starting with `$today`, `$startOf` or `$now` (`$now-1y`, `$now-90s`) is refused at boot, naming the tokens you may use.
- A filter bar's conditions read from the page address resolve these tokens too. Any other `$` value in the address is ignored.

:::

## Related reading

- **Data Binding**: the `dataSource` filter and its operators.
- **Page References**: the page `window` a reader picks, read through `$window.start`.
- **Records Overview**: the same tokens in the `filter` query parameter.
