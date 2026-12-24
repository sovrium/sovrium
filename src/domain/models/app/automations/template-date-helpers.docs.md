# Date Helpers

> The template helpers that print, read, move and compare dates, with the pattern tokens and the timezone they use.

Use when the person asks: "write the date as 15 March 2026", "the due date is 30 days after the order", "how many days late is it?", "in French, with the weekday".

## Operation

No operation ships for this yet: write the helper in the step's text.

## Config

```yaml
automations:
  - name: due-reminder
    trigger: { type: webhook, method: POST }
    actions:
      - name: send
        type: email
        operator: send
        props:
          to: '{{trigger.data.body.email}}'
          subject: 'Due {{formatDate (addDays trigger.data.body.orderedAt 30) "dd MMMM yyyy" "Europe/Paris" "fr-FR"}}'
          body: 'Days left: {{dateDiff (addDays trigger.data.body.orderedAt 30) (now)}}'
```

## Constraints

- Dates are ISO 8601 instants (`2026-10-08T14:30:00.000Z`). `timezone` is an IANA name, by default `SOVRIUM_TIMEZONE` (UTC when unset). `locale` is a BCP-47 tag, for names.
- `now`: the current instant. `today [timezone]`: `yyyy-MM-dd`. Passed to a helper, both need parentheses: `(now)`.
- `formatDate v pattern [timezone] [locale]`; `parseDate text pattern [timezone]` (`{{parseDate "15/03/2026" "dd/MM/yyyy"}}`).
- `addMinutes`, `addHours`, `addDays`, `addMonths`, `addYears` (`v n`); `subtractMinutes`, `subtractHours`, `subtractDays`, `subtractMonths`, `subtractYears` (`{{subtractHours (now) 2}}`).
- `dateDiff a b`: whole days from `b` to `a` (`0` when either is unreadable).
- `startOf v unit [timezone]` / `endOf …`: unit `second`, `minute`, `hour`, `day`, `week`, `month` or `year`.
- `dayOfWeek v [timezone] [locale]`: the full weekday name (`samedi`). `isWeekday` / `isWeekend v [timezone]`: both `false` when unreadable.
- `timestamp v`: milliseconds since 1970. `fromTimestamp ms`: back to an instant.

## Constraints on patterns

- `yyyy` (alias `YYYY`) year; `MM` month; `dd` (alias `DD`) day; `d` (alias `D`) day without leading zero, format only; `HH` hour, 24-hour; `mm` minute; `ss` second.
- `MMMM` / `MMM`: month name, full or short, localised; `EEEE` / `EEE`: weekday name. Format only.
- Quote a literal letter: `{{formatDate value "dd MMMM 'at' HH:mm"}}`.
- Any other token, including the twelve-hour `h` and the AM/PM `A`, renders an empty string. `parseDate` cannot read month or weekday names back.

## Prove it live

`sovrium automations test due-reminder --input run.json` with `orderedAt: 2026-03-01T09:00:00Z` sends the subject `Due 31 mars 2026`.
