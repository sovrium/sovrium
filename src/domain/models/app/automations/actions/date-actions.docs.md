# Date Actions

> Timezone- and locale-aware date work inside an automation: eight operators over a closed token set, and the omissions that keep it eight.

Render an instant, read one back out of a string, shift it, measure between two, or snap to a calendar boundary.

```yaml
- name: dueLabel
  type: date
  operator: format
  props:
    input: '{{trigger.data.dueAt}}'
    pattern: "EEEE d MMMM yyyy 'at' HH:mm"
    timezone: Europe/Paris
    locale: fr-FR
```

## The operators

| Operator   | Required props               | Optional props                  | Output                                        |
| ---------- | ---------------------------- | ------------------------------- | --------------------------------------------- |
| `format`   | `input`, `pattern`           | `timezone`, `locale`            | `{ formatted }`                               |
| `parse`    | `input`, `pattern`           | `timezone`                      | `{ instant, valid }`                          |
| `add`      | `input` plus a duration part | `timezone`                      | `{ instant }`                                 |
| `subtract` | `input` plus a duration part | `timezone`                      | `{ instant }`                                 |
| `diff`     | `from`, `to`, `unit`         | `timezone`                      | `{ value }`                                   |
| `startOf`  | `input`, `unit`              | `timezone`                      | `{ instant }`                                 |
| `endOf`    | `input`, `unit`              | `timezone`                      | `{ instant }`                                 |
| `now`      | none                         | `pattern`, `timezone`, `locale` | `{ instant }`, and `formatted` with a pattern |

<!-- sovrium:options DateActionSchema -->

`instant` is always an ISO 8601 string. `timezone` is an IANA name, defaulting to `SOVRIUM_TIMEZONE` (UTC when unset); prefer a named zone to a fixed offset where daylight saving applies. `locale` (default `en-US`) only changes month and weekday names.

## Pattern tokens

| Token  | Meaning                        | Parseable |
| ------ | ------------------------------ | --------- |
| `yyyy` | Calendar year, four digits     | yes       |
| `MM`   | Month, two digits              | yes       |
| `dd`   | Day of month, two digits       | yes       |
| `d`    | Day of month, no leading zero  | no        |
| `HH`   | Hour, two digits, 24-hour      | yes       |
| `mm`   | Minute, two digits             | yes       |
| `ss`   | Second, two digits             | yes       |
| `MMMM` | Month name, full, localised    | no        |
| `MMM`  | Month name, short, localised   | no        |
| `EEEE` | Weekday name, full, localised  | no        |
| `EEE`  | Weekday name, short, localised | no        |
| `YYYY` | Legacy alias of `yyyy`         | yes       |
| `DD`   | Legacy alias of `dd`           | yes       |
| `D`    | Legacy alias of `d`            | no        |

Quote a literal letter: `"yyyy-MM-dd'T'HH:mm:ss"`.

:::details When a pattern is refused

- Every letter outside quotes must be a token above. Any other letter fails the step.
- `parse` cannot read the name tokens or `d`: read a day with `dd`. `parse` takes no `locale`.
- From `context.actions.date.*`, an invalid timezone or token fails the same way.

:::

## `parse` reports validity as data

A string that does not match the pattern succeeds with `valid: false` and a null `instant`, so you can route it. Only a malformed pattern fails the step.

```yaml
- name: readDueDate
  type: date
  operator: parse
  props:
    input: '{{trigger.data.dueDate}}'
    pattern: dd/MM/yyyy
    timezone: Europe/Paris
```

```yaml
- name: routeInvalid
  type: filter
  operator: continue
  props:
    condition:
      conditions: [{ field: '{{readDueDate.valid}}', operator: equals, value: true }]
    onFalse: skip
```

## Adding and subtracting

`add` and `subtract` take one or more duration parts.

```yaml
- name: reminderAt
  type: date
  operator: add
  props: { input: '{{trigger.data.dueAt}}', days: 1, hours: 6, timezone: Europe/Paris }
```

| Component | Resolved as                                                |
| --------- | ---------------------------------------------------------- |
| `years`   | **Calendar**: daylight-saving aware, wall clock preserved  |
| `months`  | **Calendar**: 31 January plus one month is 28 February     |
| `weeks`   | **Calendar**: daylight-saving aware                        |
| `days`    | **Calendar**: a day across a change is 23 or 25 real hours |
| `hours`   | **Elapsed**: always 60 minutes                             |
| `minutes` | **Elapsed**: unaffected by daylight saving                 |
| `seconds` | **Elapsed**: unaffected by daylight saving                 |

Across a spring-forward, `days: 1` from noon lands on noon (23 real hours) and `hours: 24` on 13:00. Larger units apply first, so 31 January plus one month and six hours is 28 February plus six hours.

:::details When a duration is refused

A step with no duration part is refused at load.

:::

## `diff`, `startOf` and `endOf`

`diff` is signed (negative when `to` precedes `from`) and truncated toward zero: 47 hours is one day. Compare its result in a filter.

```yaml
- name: daysLate
  type: date
  operator: diff
  props:
    from: '{{trigger.data.dueAt}}'
    to: '{{now.instant}}'
    unit: day
    timezone: Europe/Paris
```

`unit` is singular: `year`, `month`, `week`, `day`, `hour`, `minute`, `second` or `millisecond`. `startOf` and `endOf` take the same units, except `millisecond`, computed in `timezone`.

```yaml
- name: monthStart
  type: date
  operator: startOf
  props:
    input: '{{trigger.data.occurredAt}}'
    unit: month
    timezone: Europe/Paris
```

## What is deliberately absent

- **Comparisons**: use `diff` and a filter.
- **Timezone conversion**: an instant has no zone; `format` with `timezone` covers it.
- **Weekday tests**: `format` with `EEEE`, then a filter.
- **Business days and holidays**: not available.
