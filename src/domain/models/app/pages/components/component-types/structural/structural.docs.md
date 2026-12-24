# Dividers & Spacers

> The two structural components that carry no content: separator draws a rule, optionally labelled, and spacer reserves vertical whitespace.

Use when the person asks: "add a line between the two sections", "put 'or' between the two sign-in options", "more space before the company details", "a dashed line instead of a solid one".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: signup
    path: /signup
    components:
      - { type: text, element: h2, content: Personal details }
      - { type: spacer, props: { size: lg } } # 3rem of space
      - { type: separator, label: or, props: { style: dashed } } # words in the middle of the rule
      - { type: spacer, props: { size: lg } }
      - { type: text, element: h2, content: Company details }
```

## Constraints on `separator`

- A rule between sections. Reference: shadcn/ui Separator. It declares `orientation` and `label`; the rest goes in `props`.
- `props.style` is `solid` (the default), `dashed` or `dotted`. Any other value draws a solid line, with no error: check the spelling.
- `props.className` adds Tailwind classes after the default style, so they win.
- `orientation: vertical` runs the rule between the items of a row, as in a footer's `Privacy | Terms | Status`. A vertical separator draws no label.
- `type: divider` is refused with a message naming `separator`. Rename the `type`; nothing else changes.

## Constraints on `spacer`

- Vertical whitespace, sized by `props.size`: `sm` is `0.5rem` (between tightly related rows), `md` is `1.5rem` (the default, between sibling blocks), `lg` is `3rem` (between subsections), `xl` is `5rem` (between major page sections). No shadcn counterpart.
- An unknown `size` falls back to `md`, with no error.
- `props.className` overrides the preset: `className: 'h-40'` sets the height outright.
- A spacer reads only `size`, `className` and `data-testid`. Any other `props` key is dropped.
- When one block owns the gap, put the spacing on that block's `className` instead; it survives reordering.

## Prove it live

`/signup` shows a dashed rule with "or" in its middle, with 3rem of space above and below it.
