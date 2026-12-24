# Density

> `design.density` is one ladder of three steps (compact, cozy, roomy), each fixing the row padding, field height, small-button height, gutter and dense-text size that rows, cells and chips are drawn from.

Use when the person asks: "the tables feel cramped", "give the rows more breathing room", "make the app denser", "keep the admin tight but the public pages airy".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  zones:
    - { pattern: '/app/*', zone: product }
    - { pattern: 'everything else', zone: marketing }
  density:
    default: cozy # one step looser than the shipped compact
    steps: # the shipped values: copying the ladder alone changes nothing
      compact: { rowY: 5px, controlH: 36px, buttonH: 28px, gap: 7px, text: 11px }
      cozy: { rowY: 8px, controlH: 40px, buttonH: 32px, gap: 10px, text: 13px }
      roomy: { rowY: 14px, controlH: 44px, buttonH: 36px, gap: 16px, text: 14px }
    byZone: { product: compact, marketing: roomy }
```

<!-- sovrium:options DensitySchema depth=2 -->

<!-- sovrium:options DensityStepSchema -->

## Constraints

- An app with no `density` runs at `compact`. Each page carries its step as `data-density` on `<html>`.
- `rowY` pads a `table`'s header cells and rows. `text` sizes small in-cell content: a JSON preview, an array chip, inline code, a colour code, a barcode caption. `gap` is the gutter inside a badge.
- `controlH` is the height of a field, `buttonH` of a small button. They only reach controls under `controls: scaled`: **Scaled Controls**.
- Each number becomes a CSS variable: `--sv-density-row-y`, `-control-h`, `-button-h`, `-gap` and `-text`.
- Refused: a step without all five numbers, or a ladder without all three steps.
- Refused: a step name other than `compact`, `cozy` and `roomy`, such as `cosy`.
- Refused: a value that is not a number in `px` or `rem`: no percentage, no `clamp()`, no bare number.
- A `table`'s own `rowHeight` is separate: it picks one grid's row height inside this ladder.
- `floors` restates the two accessibility minimums the engine always holds. Only the shipped values decode, and leaving the key out changes nothing.
- An app with no `design` customisation can be served a prebuilt stylesheet. Declaring `design.density` means your stylesheet is compiled for your app, once, on the first request, so that request is slower.

## Constraints on `byZone`

- `byZone` gives a zone of `design.zones` its own step, so a product area can be tighter than a marketing one.
- Refused: a zone that `design.zones` does not declare. The error lists the zones you declared.
- Pages outside a named zone run at `default`. The most specific pattern wins, and a zone owns every path below its pattern, so a `/` pattern governs every page. The pattern `everything else` is the catch-all.

## Prove it live

`sovrium validate app.yaml` passes, then a page under `/app/` carries `data-density="compact"` on `<html>` and the home page `data-density="roomy"`.
