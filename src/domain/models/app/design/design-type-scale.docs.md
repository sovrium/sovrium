# Type Scale

> `design.typeScale.steps` is the app's type ladder: twelve named rungs, each a bound size, leading, weight and tracking. It is the one design key that emits a usable Tailwind utility per step.

Use when the person asks: "make the headings bigger", "the body text is too small", "shrink the big title on phones", "use our brand's type sizes".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  typeScale:
    families:
      title: { family: Inter, fallback: 'system-ui, sans-serif' }
    steps:
      display:
        size: 56px
        lineHeight: 1.25
        weight: 800
        font: title # follows the title face wherever it changes
        below:
          sm: { size: 40px, lineHeight: 1.4 } # on phones; leading may be left out
      h1: { size: '3rem', lineHeight: 1.1, weight: 700, letterSpacing: '-0.02em' }
      body: { size: '1rem', lineHeight: 1.6 }
      caption: { size: '0.8125rem', lineHeight: 1.4 }
```

<!-- sovrium:options TypeScaleStepSchema -->

## Constraints

- The twelve rungs, largest first (the order exports publish them in): `display` (the one-off size that opens a page), `h1` to `h6` (matching the `text` component's `element` values), `lead` (the standfirst), `body` (running text), `bodySmall` (help text, dense tables), `caption` (labels, timestamps, footnotes), `overline` (the small tracked-out eyebrow above a heading).
- Every rung is optional, so you can adopt the scale one rung at a time. Only `size` is required in a rung; leading and weight are inherited when left out.
- Each rung becomes a utility: `text-h1` applies size, leading, weight and tracking at once. The utility exists once the class appears in a `className` somewhere in your config.
- Each rung writes CSS variables to `:root`: `--text-h1`, `--text-h1--line-height`, `--text-h1--font-weight`, `--text-h1--letter-spacing` and `--text-h1--font-family`, so anything can read `var(--text-h1)`.
- On a heading, a rung's weight and tracking replace the heading's defaults.
- `body` and `bodySmall` also size control text when `design.density.controls` is `scaled`.
- With no `typeScale`, the `text-*` utilities draw shadcn/ui's default ladder in rem: `text-sm` 14px, `text-base` 16px, `text-2xl` 24px. `text-2xs` (10px) and `text-md` (17px) are Sovrium's own steps.

## Constraints on refusals, faces, phones and exports

- Refused: a name outside the twelve, such as `h7`.
- Refused: a `size` in anything but `px` or `rem`, such as `clamp()`. Put a fluid size on that one element's class instead.
- Refused: a `lineHeight` that is not a number. Write a ratio like `1.4`, not `24px`.
- Refused: a `font` naming a face you did not declare under `typeScale.families`.
- `letterSpacing` also takes `em`; the DTCG export lists it as unmappable.
- `text-display` does not set the typeface: a heading keeps the `title` face, then `body`. To force a rung's face, write `font-(family-name:--text-display--font-family)`.
- `below.sm` applies below `design.breakpoints.sm` (else `40rem`), with no `max-sm:` class needed. `sm` is the only breakpoint accepted, in the rung's own units.
- `sovrium design-system` publishes the ladder as a Type scale section. In the DTCG document each rung is a `typography` token, and a `below.sm` size sits in its `$extensions` under `com.sovrium.design-system`.

## Prove it live

`sovrium validate app.yaml` passes, then a text with `className: text-h1` renders at 48px and the `display` heading drops to 40px in a phone-width window.
