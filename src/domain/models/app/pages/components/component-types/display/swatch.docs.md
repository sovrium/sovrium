# Design Token Swatches

> The `swatch` component: one design token drawn by name, a colour as a chip with its contrast grade, or an easing token as a curve.

Use when the person asks: "show our brand colours on a style guide page", "show whether the primary colour passes contrast", "show the animation curves we use".

## Operation

No operation ships for this yet: edit the config below.

## Config

Name a custom property (`--primary`, `--chart-1`) or a ramp step (`neutral-500`).

```yaml
pages:
  - name: style-guide
    path: /style-guide
    components:
      - type: swatch
        token: '--primary'
        label: 'Primary' # defaults to the token name
        showHex: true
        contrastAgainst: '--background' # adds the contrast ratio and its WCAG grade
        source: cascade # follows a dark-mode switch
      - { type: swatch, variant: curve, token: enter, showValue: true, size: 96 } # a square plot
```

<!-- sovrium:options type:swatch -->

## Constraints

- `source: cascade` paints from the live custom property, so the chip follows a dark-mode switch; use it for role tokens.
- `literal` (the default) resolves once, and is the only choice for a ramp step.
- `variant: curve` draws an easing token as a curve; `size` sets the side of its square plot.

## Prove it live

Open `/style-guide`: the Primary chip shows its hex value and a contrast ratio with its grade. Switch to dark: the chip changes colour.
