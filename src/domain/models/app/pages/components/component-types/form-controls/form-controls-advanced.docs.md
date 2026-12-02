# Date, Range & Record Controls

> The four remaining form controls: slider, date-picker, date-range-picker and record-picker.

These controls take values a text box handles badly: a number on a scale, a date, a period, a linked record, a rating and a signature. Any of them can also narrow the data on the page.

```yaml
components:
  - { type: slider, min: 0, max: 100, step: 5, showValue: true, props: { name: score } } # defaultValue: a number, or a pair
  - { type: date-picker, datePickerMode: range, props: { name: stay } } # datePickerMode, not mode
```

Reference: shadcn/ui Slider. Reference: shadcn/ui Date Picker.

<!-- sovrium:options type:slider -->

<!-- sovrium:options type:date-picker -->

## `date-range-picker`

A period, with two calendars and presets resolved against today's date. Reach for `date-picker` with `datePickerMode: range` when you want one calendar and no presets.

```yaml
components:
  - type: date-range-picker
    label: Period
    name: period # submits one value: 2026-09-01/2026-09-30
    value: 2026-09-01/2026-09-30
    months: 2 # one or two calendars
    presets: [today, last-7-days, this-month, last-month] # omit for no preset column
```

The presets are `today`, `yesterday`, `last-7-days`, `last-30-days`, `this-month`, `last-month`, `this-quarter`, `last-quarter`, `this-year` and `last-year`. Each resolves when the panel opens, so a bookmarked dashboard shows the current quarter.

:::details When a period value is refused

A preset name in `value` is refused: `value` takes dates (`2026-09-01/2026-09-30`), and presets go in `presets`.

:::

<!-- sovrium:options type:date-range-picker -->

## `record-picker`

Search another table and link the row you find, by the column that names it. Reach for `record-picker` when no `relationship` column draws one for you: in a filter bar, a panel, a step writing elsewhere.

```yaml
tables:
  - name: companies
    fields:
      - { name: name, type: single-line-text }
      - { name: city, type: single-line-text }
pages:
  - name: Company picker
    path: /companies/pick
    components:
      - type: record-picker
        dataSource:
          table: companies
          displayField: name # searched and shown; without it, the picker searches by id
          filter: [{ field: city, operator: eq, value: Lyon }] # applied on the server
          pageSize: 20 # the default; at most 100
        allowCreate: true # absent for a reader who cannot insert
```

`multiple` links several records as chips, capped by `maxLinked`. `readOnly` shows the link with no search box.

<!-- sovrium:options type:record-picker depth=3 -->

## `rating`

A row of stars that reads a `rating` field, and inside a form writes it as a whole number. Stars come from `max`, else the field's `max`, else five. `allowHalf` rounds a read-only average to half stars.

```yaml
- { type: rating, field: satisfaction, max: 5 }
```

<!-- sovrium:options type:rating -->

## `signature-pad`

The control that writes a `signature` field. The signer reads `statement`, draws or types their name (`allowTyped`, on by default), and presses Sign. Reference: shadcn/ui Button, Item.

```yaml
- type: signature-pad
  field: acceptance
  statement: I accept the quote of $record.total.
```

The server stores the image, the signer, the time and the statement as read, so a later config edit cannot change what was signed. A signed field shows "Signed by … on …".

On a signing flow's page, the pad signs as the person the link was sent to, with the statement frozen when the request was sent. She may decline, with a reason, and the flow may ask for a six-digit code first.

:::details When a signature is refused

- The signer must be signed in and allowed to write the field.
- A statement that no longer matches what was read is refused.
- A field is signed once; afterwards the pad shows no well.

:::

<!-- sovrium:options type:signature-pad -->

## Narrowing data from a control

`publishes` sends a control's value to the data components on the same channel (`dataSource.bindTo` with `sharedFilter: {}`, see **Data Binding**). `{ bindTo, param }` sends a request param; `{ bindTo, field, operator }` adds a condition, ANDed with the others.

```yaml
name: my-app
tables:
  - id: 1
    name: deals
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: stage, type: single-select, options: [lead, won, lost] }
      - { id: 3, name: amount, type: currency, currency: EUR }
      - { id: 4, name: closing, type: date }
pages:
  - name: Pipeline
    path: /pipeline
    components:
      - type: search-input
        placeholder: Search deals
        publishes: { bindTo: deals, param: q, url: true } # url keeps it in the address
      - type: toggle-group
        toggleType: multiple
        options: [{ value: lead, label: Lead }, { value: won, label: Won }]
        publishes: { bindTo: deals, field: stage, operator: in } # any of the pressed values
      - type: slider
        min: 0
        max: 100000
        publishes: { bindTo: deals, field: amount, operator: lte } # sent on release
      - type: date-range-picker
        publishes: { bindTo: deals, field: closing } # both ends included
      - type: table
        dataSource: { table: deals, bindTo: deals, sharedFilter: {} }
        columns: [{ field: title, label: Title }, { field: stage, label: Stage }]
```

A select publishes its value, or values comma-joined. A `switch` or `toggle` adds its condition while on (comparing `value`, default `true`). A `date-range-picker` can also send `params: { from, to }`. Clearing a control withdraws its value.

:::details When `sovrium validate` warns about a channel

- A channel a data component listens to and no control publishes on, or the reverse. Check the spelling of `bindTo`.
- An export button reading a channel nothing on its page publishes on, named by its label.

:::
