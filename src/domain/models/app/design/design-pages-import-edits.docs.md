# What a Page Import Writes

> Which edits of a reworked page `sovrium design-system import --pages` writes back to the config, and which it reports and keeps as they are.

Use when the person asks: "why did the designer's colour not come across", "which changes from Figma were applied", "the import ignored my new border", "why is the bound text unchanged".

## Operation

No operation ships for this: run `sovrium design-system import <file> --pages --config app.yaml` and read its report.

## Config

A container the designer moved to a two-column grid with a wider gap comes back as token classes:

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: container
        props: { className: 'flex flex-col gap-4' } # the base width
        responsive:
          md: { props: { className: 'grid grid-cols-2 gap-6' } } # a breakpoint's layout
        children: [{ type: text, element: h1, content: Bookings }]
```

## Constraints on what is written

- A node's place among its siblings, or a move to another parent on the page: written as a move, its bindings and rules carried along. A deletion removes it.
- `variant` and `size`: as drawn; a badge's tone as its `badgeVariant`.
- A container's direction, gap, alignment, padding and width, at the base and each breakpoint: as the token's utility class (`gap-6`), on the spacing scale only. Without `design.spacing`, lengths are read against the default scale (`4` is `1rem`).
- A colour equal to a colour token, and a text size equal to a type step: as the token's class (`bg-muted`, `text-primary`, `text-lead`).
- Literal text: as drawn. Translated copy (`$t:`): in the default language's entry for that key; the report lists every other language holding the key as needing translation.
- A value a template placement passes as one text input (`$heading`): as that placement's `vars.heading`.
- A new node drawn with a kit component: added without bindings, with its `class` list, and named in the report.
- Structure (order, moves, deletions, additions) is read at the base width. A breakpoint's drawing contributes its layout only, written to `responsive.<bp>.props.className`.
- Edits to the components a page passes into a template's `children` or `slots` are written like any other edit.

## Constraints on what is kept

- Every edit not carried is named in the report with its reason.
- A value off the token scale, or a colour or size no token holds: reported with the nearest token, never written.
- A class or style the import does not read (`italic`, a border): named on its node.
- A layer that is no kit component: refused by name. The kit components inside it are still read.
- Text a binding fills (`$record.*`, `$currentUser.*`, `$param.*`): refused, the binding stays. The page `path` and `meta`: refused.
- A template's, a library block's or an expanded reference's own nodes: refused. The placement's move, removal and `$variable` values are written. Templates themselves are never imported.
- An island's internals, such as a bound table's rows: not read.
- A new collapsible with an empty trigger: refused, since it needs a `triggerLabel`. Its children are still read.
- A `$t:` edit when the text holds more than its key, when the default language has no entry, or in a TypeScript config: not written.
- Two different edits of one translated key: the import is refused and writes nothing.

## Prove it live

`sovrium design-system import dashboard.figma.json --pages --config app.yaml` lists, per page, each change it would write and each edit it keeps, with the reason.
