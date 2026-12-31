# Date Arithmetic

> Shift a date by a duration, measure between two dates, or snap one to the start or end of its month, across daylight-saving changes.

Use when the person asks: "remind them the day after the due date at 6 in the morning", "how many days late is this invoice", "group the sales by the first day of their month".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: late-invoice
    trigger: { type: webhook, method: POST }
    actions:
      - { name: now, type: date, operator: now, props: {} }
      - {
          name: reminderAt,
          type: date,
          operator: add,
          props:
            { input: '{{trigger.data.body.dueAt}}', days: 1, hours: 6, timezone: Europe/Paris },
        }
      - {
          name: daysLate,
          type: date,
          operator: diff,
          props:
            {
              from: '{{trigger.data.body.dueAt}}',
              to: '{{now.instant}}',
              unit: day,
              timezone: Europe/Paris,
            },
        }
      - {
          name: monthStart,
          type: date,
          operator: startOf,
          props: { input: '{{trigger.data.body.dueAt}}', unit: month, timezone: Europe/Paris },
        }
```

## Constraints on `add` and `subtract`

- They take `input` and one or more duration parts, and give `{ instant }`. A step with no duration part is refused at load.
- Calendar parts, daylight-saving aware with the wall clock preserved: `years`, `months` (31 January plus one month is 28 February), `weeks`, `days` (a day across a change is 23 or 25 real hours).
- Elapsed parts, unaffected by daylight saving: `hours` (always 60 minutes), `minutes`, `seconds`.
- Across a spring-forward, `days: 1` from noon lands on noon (23 real hours) and `hours: 24` on 13:00.
- Larger units apply first, so 31 January plus one month and six hours is 28 February plus six hours.

## Constraints on `diff`, `startOf` and `endOf`

- `diff` takes `from`, `to` and `unit`, and gives `{ value }`: signed (negative when `to` precedes `from`) and truncated toward zero, so 47 hours is one day. Compare its result in a filter.
- `unit` is singular: `year`, `month`, `week`, `day`, `hour`, `minute`, `second` or `millisecond`.
- `startOf` and `endOf` take `input` and `unit` (the same units, except `millisecond`), computed in `timezone`, and give `{ instant }`.
- Every operator takes `timezone`, an IANA name defaulting to `SOVRIUM_TIMEZONE` (UTC when unset).

## Constraints on what is absent

- Comparisons: use `diff` and a filter.
- Timezone conversion: an instant has no zone; `format` with `timezone` covers it.
- Weekday tests: `format` with `EEEE`, then a filter.
- Business days and holidays: not available.

## Prove it live

`sovrium automations test late-invoice --step monthStart --input run.json` with `{ "trigger": { "body": { "dueAt": "2026-03-17T10:00:00Z" } } }` outputs `instant: 2026-02-28T23:00:00.000Z`, midnight on 1 March in Paris.
