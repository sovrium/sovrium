# Responsive Design

> `design.breakpoints` names the widths at which the layout changes its mind, and every name becomes a Tailwind variant prefix.

Each breakpoint is a name and a minimum width. The name becomes a utility prefix that applies from that width up.

```yaml
design:
  breakpoints:
    sm: '640px'
    md: '768px'
    lg: '1024px'
    xl: '1280px'
    '2xl': '1536px'
```

Names are lowercase letters and digits. Values must be in `px`; `rem`, `em` and `%` are refused, so a threshold never moves with the font size.

## Per-breakpoint overrides

Write the narrowest layout unprefixed, then layer wider screens on top.

```yaml
pages:
  - name: Home
    path: /
    components:
      - type: container
        element: section
        props:
          className: 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4'
        children:
          - { type: card, props: { className: 'p-4 md:p-6' } }
          - { type: card, props: { className: 'p-4 md:p-6' } }
          - { type: card, props: { className: 'p-4 md:p-6' } }
```

One column everywhere, two from 768px, three from 1024px. The cards' padding grows from `md` up.

## Custom tiers

Your own names work the same way.

```yaml
design:
  breakpoints:
    phone: '480px'
    tablet: '834px'
    wide: '1440px'
```

```yaml
pages:
  - name: Home
    path: /
    components:
      - type: container
        props: { className: 'flex-col tablet:flex-row wide:gap-12' }
```
