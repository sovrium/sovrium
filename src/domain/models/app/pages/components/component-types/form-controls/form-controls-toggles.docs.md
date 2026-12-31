# Checkboxes, Switches and Toggles

> `checkbox`, `radio-group`, `switch`, `toggle` and `toggle-group`: the on-off and one-of-a-few controls, and when to use each.

Use when the person asks: "add an I agree to the terms box", "let them pick a plan among three", "a switch to turn notifications on", "bold, italic and underline buttons that stay pressed".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: preferences
    path: /preferences
    components:
      - { type: checkbox, props: { name: terms, label: I agree to the terms } }
      - type: radio-group
        props: { name: plan }
        options: [{ label: Starter, value: starter }, { label: Team, value: team }]
      - { type: switch, props: { name: notifications, label: Notifications } }
      - type: toggle-group
        toggleType: multiple
        spacing: 0 # 0 joins the buttons
        toggleVariant: outline # adds a border
        options: [{ value: bold, label: Bold }, { value: italic, label: Italic }]
```

<!-- sovrium:options type:checkbox -->

<!-- sovrium:options type:radio-group -->

<!-- sovrium:options type:switch -->

<!-- sovrium:options type:toggle -->

<!-- sovrium:options type:toggle-group -->

## Constraints

- Use `switch` when the change takes effect immediately, and `checkbox` when it takes effect on submit.
- A `radio-group` is one choice among a few, all visible.
- `indeterminate` draws a checkbox's mixed state.
- A `toggle` is a button that stays pressed; a `toggle-group` groups several, `spacing` apart (`0` joins them). `toggleVariant: outline` adds a border.
- A `switch` or `toggle` can narrow a table while on: **Date, Range & Record Controls**.
- Reference: shadcn/ui Checkbox. Reference: shadcn/ui Radio Group. Reference: shadcn/ui Switch. Reference: shadcn/ui Toggle. Reference: shadcn/ui Toggle Group.

## Prove it live

Open `/preferences`: pressing Bold keeps it pressed beside Italic, with no gap between them.
