# Interactive Components

> Buttons a reader clicks: `button` with its variants, sizes, icon and confirmation, `button-group` for joined controls, and `theme-toggle`.

Use when the person asks: "add a Delete button that asks first", "make the button red", "add zoom in and zoom out buttons side by side", "let visitors switch to dark mode", "add a button to import a CSV".

## Operation

No operation ships for this yet: edit the config below.

## Config

A `button` runs an `action`, an `interactions` behaviour, or both. Reference: shadcn/ui Button.

```yaml
tables:
  - name: projects
    fields: [{ id: 1, name: name, type: single-line-text }]
pages:
  - name: project
    path: /projects/:id
    dataSource: { table: projects }
    components:
      - type: button
        label: Delete project
        variant: destructive
        icon: trash-2 # a Lucide icon before the label
        confirm: { title: Delete this project?, message: Its records are deleted too. }
        action: { type: crud, operation: delete, table: projects }
      - type: button-group
        props: { label: Zoom } # names the group
        children:
          - { type: button, label: Zoom out, size: icon, icon: minus }
          - { type: button, label: Zoom in, size: icon, icon: plus }
      - type: theme-toggle # light or dark, remembered
```

<!-- sovrium:options type:button -->

<!-- sovrium:options type:theme-toggle -->

## Constraints on `button`

- `variant` is `default`, `destructive`, `outline`, `secondary`, `ghost`, `link` or `fab`.
- `size` is `xs`, `sm`, `default` or `lg`, or `icon-xs`, `icon-sm`, `icon` and `icon-lg` for a square icon button whose `label` becomes its accessible name.
- Refused: an icon size without both `icon` and `label`. The label names the button for screen readers.
- `loading: true` shows a spinner, and `props.disabled` disables it.
- `props.href` makes the button a link that keeps its look. An `href` that is neither a path on this site nor a web address is dropped.
- `confirm` asks before the action runs. Its confirm button is red only when the button is `destructive` or its request is a `DELETE`.
- A `destructive` button is a red tint. For solid red on every one, set `design.components.button.variants.destructive.root` to `bg-destructive text-white hover:bg-destructive/90`.
- `{ action: openImport, table }` opens the CSV import dialog, for readers who may create records in that table.
- To disable a button on some records or follow what a table read: **Button Conditions & Outcomes**. What happens once its action answers: **After a Button's Action Answers**.

## Constraints on `button-group` and `theme-toggle`

- A `button-group` joins related buttons into one control. Its `children` are buttons, a `text` such as "Page 4 of 9", a vertical `separator`, or another group.
- `orientation: vertical` stacks them, as in a zoom control. Add a `dropdown-menu` for a split button.
- `theme-toggle` switches between light and dark, and remembers the choice.
- Links, alerts, badges and the consent control have their own pages: **Links and the Current Item**, **Alerts and Badges**, **Visitor Consent Choice**.

## Prove it live

Open `/projects/1` and click Delete project: a dialog asks "Delete this project?" before anything is deleted. Click the theme toggle and reload: the page stays dark.
