# Responsive Design

> `design.breakpoints` names the widths at which the layout changes its mind, and every name becomes a Tailwind variant prefix.

Use when the person asks: "make it work on phones", "show three columns on desktop and one on mobile", "add a tablet size", "more padding on big screens".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  breakpoints:
    { sm: '640px', md: '768px', lg: '1024px', xl: '1280px', '2xl': '1536px', tablet: '834px' }
pages:
  - name: home
    path: /
    components:
      - type: container
        element: section
        props: { className: 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 tablet:gap-8' }
        children:
          - { type: card, props: { className: 'p-4 md:p-6' } }
          - { type: card, props: { className: 'p-4 md:p-6' } }
          - { type: card, props: { className: 'p-4 md:p-6' } }
```

One column everywhere, two from 768px, three from 1024px; the cards' padding grows from `md` up.

## Constraints

- Each breakpoint is a name and a minimum width. The name becomes a utility prefix that applies from that width up.
- Write the narrowest layout unprefixed, then layer wider screens on top.
- Your own names work the same way: `phone`, `tablet`, `wide` make `tablet:flex-row` and `wide:gap-12`.
- Names are lowercase letters and digits.
- Values must be in `px`. Refused: `rem`, `em` and `%`, so a threshold never moves with the font size.

## Prove it live

`sovrium validate app.yaml` passes; at 1024px wide `/` shows three cards in a row, and at 375px they stack.
