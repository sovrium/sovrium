# Scaled Controls

> `design.density.controls: scaled` sizes every button, field, select, menu, tab and sidebar entry from the density step, not only table rows.

Use when the person asks: "make all the buttons bigger", "the fields are too small on a tablet", "bigger touch targets everywhere", "larger text in the forms".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  typeScale:
    steps:
      body: { size: 17px, lineHeight: 1.53 } # control text
      bodySmall: { size: 15px, lineHeight: 1.47 } # small-control text
  density:
    controls: scaled
    default: cozy
    steps:
      compact: { rowY: 8px, controlH: 44px, buttonH: 44px, gap: 8px, text: 15px }
      cozy: { rowY: 12px, controlH: 48px, buttonH: 44px, gap: 8px, text: 15px }
      roomy: { rowY: 16px, controlH: 56px, buttonH: 48px, gap: 16px, text: 17px }
```

Here a button, a field and a select are 48px high with 17px text, and small buttons, such as Load more, are 44px with 15px text.

## Constraints

- Under `controls: fixed`, the default, only table rows and cells follow the step.
- Control text takes the `body` step of `design.typeScale`, and `bodySmall` for small controls.
- Refused under `controls: scaled`: a `controlH` below 24px or a `buttonH` below 28px.
- A grid's rows are never shorter than `buttonH`, so they hold their checkboxes and links at full size. A taller `rowHeight` keeps its height.
- In a scaled control, spacing classes from `design.components` are measured in the control's own unit.

## Constraints on which controls follow

- `controlH`: ordinary buttons (a form's submit, a sign-in button, an alert dialog's buttons), fields, selects and search boxes. A date field stands level with text fields.
- `buttonH`: small buttons, menu items, a grid's View trigger, a list's grip, the buttons of a button's `confirm` question, and a record sheet's navigation, actions, tabs and footer buttons.
- At least `buttonH` tall, keeping their look: a toast's actions, a sidebar's fold control, a grid's sort buttons and checkboxes, a cell's link, breadcrumb links and the switch.
- Icon-only controls on a record sheet and a grid's row actions show their word too: Previous, Next, More actions, Close, Actions.
- Kept at their built-in size: the switch's track, the toggle, a toggle-group item, the menubar trigger, search result rows, and the height of a plain `confirm` message's buttons.

## Prove it live

`sovrium validate app.yaml` passes, then a form's submit button measures 48px high in the browser's inspector.
