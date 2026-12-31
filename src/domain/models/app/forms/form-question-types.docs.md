# Scales, Matrices and Rankings

> Questions shaped beyond a single input: a numbered scale with words under its two ends, a grid of statements answered on one shared scale, and a ranking that puts a list of options in order.

Use when the person asks: "ask how likely they are to recommend us, 0 to 10", "rate speed and staff from poor to good", "let them put our priorities in order".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: survey_responses
    fields:
      - { id: 1, name: visit_ratings, type: json }
      - { id: 2, name: priorities, type: multi-select, options: [price, quality, delivery] }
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
        column: visit_ratings
        label: Rate your last visit
        matrix:
          rows:
            [
              { value: speed, label: Speed of service },
              { value: staff, label: Friendliness of staff },
            ]
          columns: [{ value: poor, label: Poor }, { value: good, label: Good }]
      - { kind: table-field, column: priorities, label: What matters most to you?, ranking: true }
```

<!-- sovrium:options FormScaleSchema -->

<!-- sovrium:options FormMatrixSchema -->

## Constraints

- Scale: `inputType: scale`, or an `integer` column with `scale`; stores a number (`9`). One button per whole number from `min` to `max`, with `minLabel` and `maxLabel` under the ends. `preset: nps`'s end labels may be reworded.
- Matrix: `inputType: matrix`, or a `json` column with `matrix`; stores `{ "speed": "good", "staff": "poor" }`. `multiple: true` lets a row take several answers. A required matrix needs every row answered.
- Ranking: `inputType: ranking` with `options`, or a `multi-select` column with `ranking: true`; stores every option in order. Ordered with Move up and Move down; answered once an option moves or "Keep this order" is ticked; untouched, it stores nothing.
- Refused: `min` or `max` beside `preset: nps`; `scale` on a non-`integer` column; a matrix on a non-`json` column or listing a row or column twice; `ranking` on a non-`multi-select` column; a standalone ranking with fewer than two options.
- Refused on submit: a number outside the scale; a row or column the matrix does not list; a ranking that leaves out, repeats or invents an option.
- Pictures, Other, ratings and limited places: **Choice Questions**. Dates, addresses and others: **Dates, Addresses & Other Answers**.

## Prove it live

Answer 9, Good and Good, and a reordered list: the response row holds `{"speed":"good","staff":"good"}` and the list in your order.
