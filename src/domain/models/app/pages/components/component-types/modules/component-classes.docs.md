# Styling a Component's Parts

> `classes` styles the named parts of one component, such as the links of a sidebar or the title of each list row, without writing descendant selectors.

Use when the person asks: "make the menu links smaller", "the section labels in the menu should be uppercase", "change how the current page looks in the menu", "more space under the headings in this text".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: home
    path: /
    components:
      - type: sidebar
        classes:
          parts:
            link: h-8 rounded-md px-2.5 text-muted-foreground
            groupLabel: font-mono text-xs uppercase text-foreground-subtle
          states:
            current: { link: bg-primary-subtle font-medium text-primary-subtle-foreground }
        groups:
          - label: Studio
            items: [{ label: Classes, href: / }]
```

## Constraints

- `classes` takes the same shape as an entry of `design.components`, and wins over it for this instance.
- Name a part instead of writing a descendant selector such as `[&_a[aria-current=page]]:bg-primary-subtle`. The part keeps working when the markup changes.
- On the root, `props.className` still wins over `classes`.
- A prose part (`heading1`, `paragraph`, `list`, `quote`) takes any `my-*`, `mt-*` or `mb-*` margin, but a value off the spacing scale draws nothing. Use a step of the scale.

## Prove it live

On `/` the Classes link is 2rem tall and, being the current page, carries the primary-subtle background.
