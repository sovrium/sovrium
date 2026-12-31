# Sidebar Folding and Narrow Screens

> Fold a sidebar to its icons or away, place and frame it, shrink it to an icon rail on a laptop, and turn it into a menu button on a phone.

Use when the person asks: "let me hide the menu to get more room", "the menu should become a button on my phone", "only icons on a small laptop", "put the menu on the right".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: projects
    path: /projects
    components:
      - type: sidebar
        collapsible: icon # or offcanvas; none (the default) never folds
        trigger: { label: Toggle sidebar, shortcut: false } # shortcut false turns off Ctrl/Cmd+B
        railHandle: true # a thin edge that folds it when pressed
        side: right
        variant: floating # or sidebar (default), inset
        rail: { below: xl } # icons only on a laptop
        drawer: { below: md, label: Menu } # a menu button on a phone
        header: [{ type: text, content: Riverside Studio }]
        footer: [{ type: link, content: Account, props: { href: /account } }] # marked current on its page
        groups:
          - label: Projects
            items:
              - { label: Harbour wall, href: /projects/harbour-wall, icon: folder }
              - { label: Files, href: /files, icon: folder-open }
```

## Constraints on folding and framing

- `collapsible: icon` folds the sidebar to its icons, `offcanvas` slides it away; `none` (the default) never folds.
- Control or Command with B folds it, and the fold is remembered in the `sidebar_state` cookie.
- Beside the page, the sidebar fills the screen height and stays put while the page scrolls; its groups scroll between the header and the footer.
- A group's `action` (and an entry's `menuAction`) draws a button beside it.

## Constraints on `rail` and `drawer`

- `rail: { below: xl }` shrinks the sidebar to a 56px column of icons below the breakpoint; give every entry an `icon`. Labels stay for screen readers and as tooltips.
- `drawer: { below: md }` replaces it with a menu button that opens the groups in a panel.
- `below` is strict: at the breakpoint and above, the full sidebar shows.
- The drawer's close button reads "Close menu"; rename it with `sovrium.sidebar.drawerClose`. On a folding sidebar the menu button is an icon; `showLabel: true` adds its name.
- Refused: `below: mobile`, since `mobile` is the base and the range below it is empty. Use `sm`, `md`, `lg`, `xl` or `2xl`.
- Refused: a `drawer.below` at or above `rail.below`. The drawer must own the narrower range.
- A reader whose browser runs no scripts keeps the full sidebar at every width.

## Prove it live

At a phone width `/projects` shows a Menu button that opens the Projects group in a panel; at a laptop width below `xl` the sidebar is a column of icons.
