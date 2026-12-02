# Dividers & Spacers

> The two structural components that carry no content: separator draws a rule, optionally labelled, and spacer reserves vertical whitespace.

`separator` draws a line between sections, and `spacer` leaves space. Neither holds content.

```yaml
components:
  - { type: text, element: h2, content: 'Personal details' }
  - { type: spacer, props: { size: lg } }
  - { type: separator, label: 'or', props: { style: dashed } }
  - { type: spacer, props: { size: lg } }
  - { type: text, element: h2, content: 'Company details' }
```

## `separator`

A rule between sections. Reference: shadcn/ui Separator. It declares `orientation` and `label`; the rest goes in `props`.

| `props` key | Description                                                    |
| ----------- | -------------------------------------------------------------- |
| `style`     | Line style: `solid` (the default), `dashed` or `dotted`.       |
| `className` | Tailwind classes, applied after the default style so they win. |

`orientation: vertical` runs the rule between the items of a row, as in a footer's `Privacy | Terms | Status`.

`label` puts text in the middle of the rule, as between two ways to sign in. A vertical separator draws no label.

```yaml
- { type: separator, label: 'Or continue with' }
```

:::details When a separator is refused or looks plain

- `type: divider` is refused with a message naming `separator`. Rename the `type`; nothing else changes.
- A `style` other than `dashed` or `dotted` draws a solid line, with no error. Check the spelling.

:::

## `spacer`

Vertical whitespace, sized by `props.size`. Reference: no shadcn counterpart (shadcn/ui spaces sections with the parent's gap).

| `props.size` | Height   | Typical use                          |
| ------------ | -------- | ------------------------------------ |
| `sm`         | `0.5rem` | Between tightly related rows.        |
| `md`         | `1.5rem` | The default, between sibling blocks. |
| `lg`         | `3rem`   | Between subsections.                 |
| `xl`         | `5rem`   | Between major page sections.         |

`props.className` overrides the preset: `className: 'h-40'` sets the height outright. When one block owns the gap, put the spacing on that block's `className` instead; it survives reordering.

:::details When a spacer ignores a setting

- An unknown `size` falls back to `md`, with no error.
- A spacer reads only `size`, `className` and `data-testid`. Any other `props` key is dropped.

:::
