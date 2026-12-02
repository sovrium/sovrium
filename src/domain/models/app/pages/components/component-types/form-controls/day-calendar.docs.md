# Calendar

> The `calendar` component draws a calendar: a month of days to pick one date, a range, or several, inline on the page.

A `calendar` is a day grid drawn in the page: a delivery date, the nights of a stay. It reads in the page's language, and with a `name` it submits its selection with the form. Reference: shadcn/ui Calendar.

```yaml
components:
  - type: calendar
    name: delivery_date # submitted as 2026-10-16
    defaultValue: '2026-10-14'
    minDate: '2026-10-13'
    maxDate: '2026-11-30'
    disabled:
      daysOfWeek: [0, 6] # 0 is Sunday; also before, after, dates
  - type: calendar
    name: stay # submitted as 2026-10-19/2026-10-23
    mode: range # or single (default), multiple (dates joined by commas)
    months: 2 # up to three side by side
    defaultValue:
      from: '2026-10-19'
      to: '2026-10-23'
```

`defaultValue` also decides the month shown first. `captionLayout: dropdown` lets the reader jump to a month and year, and `weekStartsOn` overrides the page language's first day.

:::details When a calendar is refused

- A `defaultValue` whose shape does not match `mode` (one date, `{ from, to }`, or a list) is refused at validation.
- The keys of the month, week or day view of records (`dataSource`, `dateField`, `defaultView`…) are refused with a message naming `event-calendar`. Rename the `type` to `event-calendar` and keep every key.

:::

<!-- sovrium:options type:calendar -->
