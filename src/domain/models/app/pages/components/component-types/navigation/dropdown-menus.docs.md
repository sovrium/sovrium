# Dropdown, Context and Bar Menus

> The `dropdown-menu`, `context-menu` and `menubar` components: rows that run actions, sub-menus, switches, radio choices and theme rows.

Use when the person asks: "add an Actions menu with Export and Import", "add a right-click menu on the card", "add File, Edit and View menus", "add a sub-menu to export as CSV or PDF", "let me pick dark mode from the menu".

## Operation

No operation ships for this yet: edit the config below.

## Config

`triggerLabel` (`Menu` by default) names the button; `children` draw inside it, such as an avatar and a name. The rows are `menuItems`. Reference: shadcn/ui Dropdown Menu.

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: dropdown-menu
        triggerLabel: Orders
        classes: { parts: { content: 'rounded-none', item: 'border-l-4' } } # the open panel and its rows
        menuItems:
          - { label: Export orders, action: { type: automation, name: export-orders } }
          - label: Export as
            children: # a sub-menu, on hover or ArrowRight
              - { label: As CSV, action: { type: automation, name: export-csv } }
          - { separator: true }
          - { label: Row density, heading: true }
          - { label: Compact, radioGroup: density }
          - { label: Comfortable, radioGroup: density, toggle: checked }
          - { label: Show archived, icon: archive, toggle: unchecked } # flips without closing
```

<!-- sovrium:options type:dropdown-menu depth=3 -->

<!-- sovrium:options type:context-menu depth=3 -->

<!-- sovrium:options type:menubar depth=3 -->

## Constraints on rows

- A row's `action` runs as a button's would: `navigate` (an `http(s)` address opens a new tab), `auth` with `method: logout`, `toast`, `automation` (with `await: true` it waits and shows `onError` on failure), and `fetch` (`mode: download` saves the file).
- `{ action: openImport, table }` opens a table's import, for readers who may create records there. Refused at startup inside a sub-menu: make it a top-level row.
- ArrowLeft closes a sub-menu. A sub-menu takes every kind of row a menu takes.
- `toggle`, `radioGroup` and `heading` rows hold a starting position in the reader's browser; nothing is saved. An `action` beside `toggle` is ignored: flipping never runs anything. `toggle` on a `separator` row is ignored.
- `{ type: theme, value: light | dark | system }` rows switch the colour theme and remember it, like a `theme-toggle`. A run of them is one radio group. The `theme` action works on menu rows only, not on buttons.
- A row takes a button's `hiddenWhenRead` and `disabledWhenRead` (**Button Conditions & Outcomes**). A menu left with nothing to choose draws no button.

## Constraints on behaviour and the other menus

- If the site is updated while a page is open, a row picked afterwards is not run: the page reloads once to take the update, says so, and the reader chooses again.
- A sign-out that did not go through says you are still signed in, and the page does not leave.
- A class on `root` does not reach the open panel: use the `content` and `item` parts.
- `context-menu` opens on a right-click on its `children`. Reference: shadcn/ui Context Menu. Its rows take the same shape.
- `menubar` is an application menu bar (File, Edit, View), each entry opening a menu of the same row shape. Reference: shadcn/ui Menubar. Menu bars and context menus open sub-menus the same way.

## Prove it live

Open `/orders`, click Orders, hover Export as: the sub-menu opens. Flip Show archived: the menu stays open and the switch turns on.
