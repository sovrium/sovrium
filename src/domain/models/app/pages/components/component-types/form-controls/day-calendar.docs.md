# Calendar

> The `calendar` component draws a calendar: a month of days to pick one date, a range, or several, inline on the page.

Use when the person asks: "let clients pick a delivery date", "pick the nights of a stay", "no deliveries on weekends", "show two months side by side".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: booking
    path: /booking
    components:
      - type: calendar
        name: delivery_date # submitted as 2026-10-16
        defaultValue: '2026-10-14'
        minDate: '2026-10-13'
        maxDate: '2026-11-30'
        disabled: { daysOfWeek: [0, 6] } # 0 is Sunday; also before, after, dates
      - type: calendar
        name: stay # submitted as 2026-10-19/2026-10-23
        mode: range # or single (default), multiple (dates joined by commas)
        months: 2 # up to three side by side
        defaultValue: { from: '2026-10-19', to: '2026-10-23' }
```

<!-- sovrium:options type:calendar -->

## Constraints

- A `calendar` is a day grid drawn in the page. It reads in the page's language, and with a `name` it submits its selection with the form as ISO text. Reference: shadcn/ui Calendar.
- `defaultValue` also decides the month shown first. `captionLayout: dropdown` lets the reader jump to a month and year, and `weekStartsOn` overrides the page language's first day.
- Refused at validation: a `defaultValue` whose shape does not match `mode` (one date, `{ from, to }`, or a list).
- The keys of the month, week or day view of records (`dataSource`, `dateField`, `defaultView`…) are refused with a message naming `event-calendar`. Rename the `type` to `event-calendar` and keep every key.

## Prove it live

`/booking` shows October 2026 with the 14th selected and weekends greyed out; a submitted form carries `delivery_date=2026-10-14`.
