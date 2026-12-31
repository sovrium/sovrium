# Sidebar Sections and Landmarks

> Group a sidebar's entries into labelled sections, fold several sections into one landmark with headings, and let a section fold behind its label.

Use when the person asks: "split the menu into Tables and Files sections", "a way back to the console at the top of the menu", "let me fold the Tables section away", "screen readers should hear one Data region".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: customers
    path: /tables/customers
    components:
      - type: sidebar
        groups:
          - items: [{ label: Back to console, href: /console }] # no label: drawn first, unnamed
          - label: Tables
            landmark: Data # folds this group and the next into one landmark
            headingLevel: 2
            collapsible: true # folds behind its label; the current group opens on arrival
            items: [{ label: Customers, href: /tables/customers }]
          - label: Files
            landmark: Data
            headingLevel: 2
            items: [{ label: Uploads, href: /files/uploads }]
```

## Constraints

- Each labelled group is its own navigation landmark. `landmark` folds several groups into one, and `headingLevel` (2 to 6) heads each section inside it.
- A group with no label is drawn above the named ones: use it for a way back out, not a hand-written `link` child.
- A group takes `items`, a fetched `source`, or both, plus an `action` button beside its label (`{ icon: plus, label: New project, href: /projects/new }`).

## Constraints on refusals at startup

- A group with neither `items` nor `source`.
- `headingLevel` without `landmark`, or on a group with no `label`. `headingLevel: 1` is refused: the page title is the `h1`.
- Groups sharing a `landmark` that are not listed together.
- Two landmarks with one name, including a `landmark` equal to another group's label.
- `collapsible: true` on a group with no `label`.

## Prove it live

`/tables/customers` shows "Back to console" first, then one Data landmark with the Tables and Files headings at level 2; the Tables section is open because Customers is the current page.
