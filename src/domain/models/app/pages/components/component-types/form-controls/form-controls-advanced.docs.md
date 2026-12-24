# Date, Range & Record Controls

> `slider`, `date-picker` and `date-range-picker` take a number, a date or a period; any control narrows the page's data with `publishes`.

Use when the person asks: "a slider to filter deals by amount", "pick the period for the dashboard", "add a this-quarter shortcut", "a date field for the closing date".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: deals
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: closing, type: date }
pages:
  - name: pipeline
    path: /pipeline
    components:
      - type: slider
        min: 0
        max: 100000
        showValue: true
        publishes: { bindTo: deals, field: amount, operator: lte } # sent on release
      - type: date-range-picker
        label: Period
        name: period # submits 2026-09-01/2026-09-30
        months: 2 # one or two calendars
        presets: [today, this-month, this-quarter] # omit for none
        publishes: { bindTo: deals, field: closing } # both ends included
      - { type: date-picker, datePickerMode: single, props: { name: due } } # datePickerMode, not mode
      - type: table
        dataSource: { table: deals, bindTo: deals, sharedFilter: {} }
        columns: [{ field: title, label: Title }]
```

<!-- sovrium:options type:slider -->

<!-- sovrium:options type:date-picker -->

<!-- sovrium:options type:date-range-picker -->

## Constraints on `slider`

- It is drawn at its value on the server, so it does not jump when its script loads. A `defaultValue` past `min` or `max` starts at that end.
- A pair `defaultValue: [20, 80]` draws two thumbs that never cross. Named, it submits both ends under its name, low first. `publishes: { bindTo, field }` keeps the records from the low end to the high end, both included.
- Refused: a pair written backwards, such as `[80, 20]` (swap the ends); a pair with `operator` in `publishes` (drop `operator`); a range publisher on a one-thumb slider (give `defaultValue` a pair, or add `operator`).
- Reference: shadcn/ui Slider.

## Constraints on dates

- A `date-picker` button shows the date, else its `placeholder`, else "Pick a date" in the page language. Its `label` is for screen readers only. Reference: shadcn/ui Date Picker.
- `date-picker` with `datePickerMode: range` gives one calendar, no presets; `date-range-picker` gives presets resolved against today.
- The presets are `today`, `yesterday`, `last-7-days`, `last-30-days`, `this-month`, `last-month`, `this-quarter`, `last-quarter`, `this-year` and `last-year`. Each resolves when the panel opens, so a bookmarked dashboard shows the current quarter.
- Refused: a preset name in `value`. `value` takes dates (`2026-09-01/2026-09-30`); presets go in `presets`.
- A calendar starts its week where the page language does; `weekStartsOn: 1` starts it on Monday, as on `calendar`.

## Constraints on `publishes`

- It sends a control's value to the data components on the same channel (`dataSource.bindTo` with `sharedFilter: {}`). `{ bindTo, param }` sends a param (`url: true` keeps it in the address); `{ bindTo, field, operator }` adds a condition, ANDed with the others.
- A select publishes its value, or values comma-joined; a multiple `toggle-group` with `operator: in` keeps any of the pressed values. A `switch` or `toggle` adds its condition while on (comparing `value`, default `true`). A `date-range-picker` can also send `params: { from, to }`. Clearing a control withdraws its value.
- `sovrium validate` warns on a channel listened to and never published on, or the reverse (check `bindTo`), and on an export button, named by its label, reading a channel nothing on its page publishes on.
- Search boxes and rows: **Filter Controls on a Page**. Links: **Record Picker**. Stars: **Rating and Signature Controls**.

## Prove it live

Open `/pipeline` and drag the slider to 50,000: on release, the table keeps only deals up to that amount, without a reload.
