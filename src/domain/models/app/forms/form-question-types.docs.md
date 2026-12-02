# Scales, Matrices and Rankings

> Questions shaped beyond a single input: a numbered scale with words under its two ends, a grid of statements answered on one shared scale, and a ranking that puts a list of options in order.

A shaped question is a `standalone` field with its own `inputType`, or a table field bound to the column type that holds its answer.

```yaml
forms:
  - id: 1
    name: customer-pulse
    title: How did we do?
    submitTo: { table: survey_responses }
    fields:
      - kind: standalone
        name: recommend
        inputType: scale
        label: How likely are you to recommend us to a friend?
        scale: { preset: nps } # 0 to 10, ends labelled in the page language
      - kind: table-field
        column: visit_ratings # a json column
        label: Rate your last visit
        matrix:
          rows:
            - { value: speed, label: Speed of service }
            - { value: staff, label: Friendliness of staff }
          columns:
            - { value: poor, label: Poor }
            - { value: good, label: Good }
      - { kind: table-field, column: priorities, label: What matters most to you?, ranking: true }
```

| Question | Standalone                          | Table field                                  | Answer stored                                                        |
| -------- | ----------------------------------- | -------------------------------------------- | -------------------------------------------------------------------- |
| Scale    | `inputType: scale` with `scale`     | an `integer` column with `scale`             | a number: `9`                                                        |
| Matrix   | `inputType: matrix` with `matrix`   | a `json` column with `matrix`                | an object keyed by row: `{ "speed": "good", "staff": "fair" }`       |
| Ranking  | `inputType: ranking` with `options` | a `multi-select` column with `ranking: true` | every option, in the order given: `["price", "quality", "delivery"]` |

## Scale

One button per whole number from `min` to `max`, with `minLabel` and `maxLabel` under the two ends. `preset: nps` is the Net Promoter Score question; its end labels may be reworded.

<!-- sovrium:options FormScaleSchema -->

## Matrix

`matrix.rows` are the statements, `matrix.columns` the answers each row offers. `multiple: true` lets a row take several answers. A required matrix needs every row answered.

<!-- sovrium:options FormMatrixSchema -->

## Ranking

The respondent orders the options with Move up and Move down buttons. A ranking counts as answered once an option moves or the respondent ticks "Keep this order". Untouched, it stores nothing.

:::details When a scale, matrix or ranking is refused

- `min` or `max` beside `preset: nps`, or `scale` on a column that is not `integer`.
- A matrix on a column that is not `json`, or listing a row or column twice.
- `ranking` on a column that is not `multi-select`, or a standalone ranking with fewer than two options.
- On submit: a number outside the scale, a row or column the matrix does not list, or a ranking that leaves out, repeats or invents an option.

:::

## Picture choice

Give every option an `image` and a `radio` or `multi-select` question draws picture cards.

```yaml
- kind: standalone
  name: favourite_dish
  label: Which dish did you like best?
  inputType: radio
  options:
    - { value: tagine, label: Lamb tagine, image: /menu/tagine.avif }
    - { value: curry, label: Chickpea curry, image: /menu/curry.avif }
```

Pictures on some options only, on a `select` list or on a ranking are refused. Image addresses follow the rules of `coverImage`.

## Other choice

`other` adds a last choice with a text box. The typed text is the answer.

```yaml
- kind: standalone
  name: come_back_for
  label: What would bring you back?
  inputType: radio
  options:
    - { value: menu, label: The menu }
    - { value: prices, label: The prices }
  other: { label: Something else, maxLength: 120 }
```

<!-- sovrium:options FormOtherChoiceSchema -->

:::details When `other` is refused

- On a `select` list, a ranking, a matrix, beside option pictures or beside `optionsSource`.
- On a question `submitTo.mapping` writes into a choice column, which would refuse the typed text.
- Picked with an empty box, or longer than `maxLength` (200 unless set), the answer is refused.
- Without JavaScript, the choice posts as `__other__` and the box as `<name>.other`.

:::

## Rating

A rating draws 3 to 10 stars, hearts or thumbs-up (5 by default) and stores the number chosen.

```yaml
- kind: standalone
  name: meal_rating
  label: How was your meal?
  inputType: rating
  rating: { max: 7, style: hearts }
```

<!-- sovrium:options FormRatingSchema -->

## Times, durations and date ranges

`time` stores `HH:MM`. `duration` asks hours and minutes and stores whole seconds (1 h 30 min is `5400`). `date-range` stores `{ start, end }`; on a table field, `rangeEnd` writes the end into a second `date` column.

```yaml
fields:
  - { kind: table-field, column: check_in, rangeEnd: check_out, label: Your stay, required: true }
  - { kind: table-field, column: cleaning_time, label: Cleaning time } # a duration column
  - { kind: standalone, name: quiet_from, inputType: time, label: Quiet hours start }
```

:::details When a time, duration or range is refused

- A range missing one date, or ending before it starts.
- A JSON duration must be whole minutes in seconds, 0 to 35,999,940.
- `rangeEnd` must name another `date` column no other field asks.
- A standalone range mapped into one column. Ask it as a table field with `rangeEnd`.
- A date range read by a condition, a calculation or a recall.

:::

## Addresses and locations

`address` asks street, city, postal code and country, and stores one object in a `json` column. `location` stores `{ latitude, longitude }` from the device's « Use my location ».

```yaml
- kind: standalone
  name: shipping_address
  inputType: address
  label: Delivery address
  address: { autocomplete: true, countries: [fr, be] } # suggestions need GEOCODER_URL
- { kind: standalone, name: spot, inputType: location, label: Spot }
```

`address.autocomplete` suggests addresses from the operator's `GEOCODER_URL`. Without it, the parts are typed.

<!-- sovrium:options FormAddressSchema -->

## Repeating groups

A `repeat` field asks the same questions once per row, and writes each row as a record of a child table linked by `link`. The form needs `submitTo.table`.

```yaml
- kind: repeat
  name: attendees
  label: Attendees
  rowLabel: Attendee
  table: attendees
  link: registration
  maxRows: 5 # 10 by default, 50 at most
  fields:
    - { kind: table-field, column: full_name, label: Full name }
    - { kind: table-field, column: email, label: Email }
```

<!-- sovrium:options RepeatFieldSchema -->

:::details When a repeating group is refused

- One refused row refuses the whole submission, and nothing is stored.
- A row cannot hold a condition, a calculation or another group. A group cannot sit beside `editAfterSubmit`, in `results`, a calculation, a recall or a condition.
- In an app with accounts, the child table needs a `created-by` field, so the rows are erased with the respondent's account.

:::

## Options that run out

An option's `limit` caps how many accepted submissions may choose it. `showRemaining: true` prints « 3 left ». A full option shows « Sold out ».

:::details Limits on a limited option

- Anyone who can open the form can use up a place. On a public form, `availability.maxSubmissions` bounds it.
- A deleted submission gives its place back; a refused one takes none.
- `limit` is refused on a ranking, a matrix, choices from a table, or a write-only column. `showRemaining` needs `limit`.

:::

## Colour, password and rich text

`color` stores `#rrggbb`. `rich-text` asks a formatted answer (bold, italic, links, lists), cleaned of scripts and images. `password` hides the answer and stores only a one-way hash in a `writeOnly` text column.

Nothing in Sovrium checks an answer against that hash, so never use a password question to sign anyone in.
