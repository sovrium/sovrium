# Density

> `design.density` is one ladder of three steps (compact, cozy, roomy), each fixing the row padding, field height, small-button height, gutter and dense-text size that rows, cells and chips are drawn from.

`design.density` sets how tight your app is drawn. Pick a step with `default`, and tune the five numbers of each step.

```yaml
design:
  density:
    default: cozy # every page runs one step looser than the shipped compact
    steps:
      compact: { rowY: 5px, controlH: 36px, buttonH: 28px, gap: 7px, text: 11px }
      cozy: { rowY: 8px, controlH: 40px, buttonH: 32px, gap: 10px, text: 13px }
      roomy: { rowY: 14px, controlH: 44px, buttonH: 36px, gap: 16px, text: 14px }
```

These steps are the shipped values, so copying the ladder alone changes nothing. An app with no `density` runs at `compact`. Each page carries its step as `data-density` on `<html>`.

<!-- sovrium:options DensitySchema depth=2 -->

## The five numbers

<!-- sovrium:options DensityStepSchema -->

- `rowY` pads a `table`'s header cells and rows.
- `text` sizes small in-cell content: a JSON preview, an array chip, inline code, a colour code, a barcode caption.
- `gap` is the gutter inside a badge.
- `controlH` is the height of a field, `buttonH` of a small button. They only reach controls under `controls: scaled`.

Each becomes a CSS variable: `--sv-density-row-y`, `-control-h`, `-button-h`, `-gap` and `-text`.

:::details When a density ladder is refused

- A step without all five numbers, or a ladder without all three steps.
- A step name other than `compact`, `cozy` and `roomy`, such as `cosy`.
- A value that is not a number in `px` or `rem`: no percentage, no `clamp()`, no bare number.
- Under `controls: scaled`, a `controlH` below 24px or a `buttonH` below 28px.

:::

## Scaled controls

Under `controls: fixed`, the default, only table rows and cells follow the step. `controls: scaled` sizes every button, field, select, menu, tab and sidebar entry from the step too.

```yaml
design:
  typeScale:
    steps:
      body: { size: 17px, lineHeight: 1.53 }
      bodySmall: { size: 15px, lineHeight: 1.47 }
  density:
    controls: scaled
    default: cozy
    steps:
      compact: { rowY: 8px, controlH: 44px, buttonH: 44px, gap: 8px, text: 15px }
      cozy: { rowY: 12px, controlH: 48px, buttonH: 44px, gap: 8px, text: 15px }
      roomy: { rowY: 16px, controlH: 56px, buttonH: 48px, gap: 16px, text: 17px }
```

Here a button, a field and a select are 48px high with 17px text. Small buttons, such as Load more, are 44px with 15px text. Control text takes the `body` step of `design.typeScale`, and `bodySmall` for small controls.

:::details Which controls follow `controlH` and `buttonH`

- `controlH`: ordinary buttons (a form's submit, a sign-in button, an alert dialog's buttons), fields, selects and search boxes. A date field stands level with text fields.
- `buttonH`: small buttons, menu items, a grid's View trigger, a list's grip, the buttons of a button's `confirm` question, and a record sheet's navigation, actions, tabs and footer buttons.
- At least `buttonH` tall, keeping their look: a toast's actions, a sidebar's fold control, a grid's sort buttons and checkboxes, a cell's link, breadcrumb links and the switch.
- Icon-only controls on a record sheet and a grid's row actions show their word too: Previous, Next, More actions, Close, Actions.
- Kept at their built-in size: the switch's track, the toggle, a toggle-group item, the menubar trigger, search result rows, and the height of a plain `confirm` message's buttons.

:::

A `table`'s own `rowHeight` is separate: it picks one grid's row height inside this ladder. Under `controls: scaled`, a grid's rows are never shorter than `buttonH`, so they hold their checkboxes and links at full size. A taller row keeps its height.

## A step per zone with `byZone`

`byZone` gives a zone its own step, so a product area can be tighter than a marketing one.

```yaml
design:
  zones:
    - { pattern: '/app/*', zone: product }
    - { pattern: 'everything else', zone: marketing }
  density:
    steps:
      compact: { rowY: 5px, controlH: 36px, buttonH: 28px, gap: 7px, text: 11px }
      cozy: { rowY: 8px, controlH: 40px, buttonH: 32px, gap: 10px, text: 13px }
      roomy: { rowY: 14px, controlH: 44px, buttonH: 36px, gap: 16px, text: 14px }
    byZone:
      product: compact
      marketing: roomy
```

Pages outside a named zone run at `default`. The most specific pattern wins, and a zone owns every path below its pattern, so a `/` pattern governs every page.

:::details When `byZone` is refused

A zone that `design.zones` does not declare is refused. The error lists the zones you declared.

:::

## `floors`

`floors` restates the two accessibility minimums the engine always holds. Only the shipped values decode, and leaving the key out changes nothing.

:::details Why the first request is slower with a ladder

An app with no `design` customisation can be served a prebuilt stylesheet. Declaring `design.density` means your stylesheet is compiled for your app, once, on the first request.

:::
