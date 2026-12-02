# Type Scale

> `design.typeScale.steps` is the app's type ladder: twelve named rungs, each a bound size, leading, weight and tracking. It is the one design key that emits a usable Tailwind utility per step.

`design.typeScale.steps` is your type ladder. Each rung sets a size with its leading, weight and tracking, and becomes a utility: `text-h1` applies all four at once.

```yaml
design:
  typeScale:
    steps:
      h1:
        size: '3rem'
        lineHeight: 1.1
        weight: 700
        letterSpacing: '-0.02em'
      body:
        size: '1rem'
        lineHeight: 1.6
      caption:
        size: '0.8125rem'
        lineHeight: 1.4
```

Every rung is optional, so you can adopt the scale one rung at a time.

With no `typeScale`, the `text-*` utilities draw shadcn/ui's default ladder: `text-sm` 14px, `text-base` 16px, `text-2xl` 24px, in rem. `text-2xs` (10px) and `text-md` (17px) are Sovrium's own steps.

## The twelve rungs

Largest first, the order exports publish them in:

- `display`: the one-off size that opens a page, above `h1`.
- `h1` to `h6`: the heading levels, matching the `text` component's `element` values.
- `lead`: the standfirst paragraph, set larger than body.
- `body`: running text.
- `bodySmall`: help text, dense tables.
- `caption`: labels, timestamps, footnotes.
- `overline`: the small tracked-out eyebrow above a heading.

`body` and `bodySmall` also size control text when `design.density.controls` is `scaled`.

<!-- sovrium:options TypeScaleStepSchema -->

Only `size` is required. Leading and weight are inherited when left out. On a heading, a rung's weight and tracking replace the heading's defaults.

:::details When a rung is refused

- A name outside the twelve, such as `h7`.
- A `size` in anything but `px` or `rem`, such as `clamp()`. Put a fluid size on that one element's class instead.
- A `lineHeight` that is not a number. Write a ratio like `1.4`, not `24px`.
- A `font` naming a face you did not declare under `typeScale.families`.

`letterSpacing` also takes `em`. The DTCG export lists it as unmappable.

:::

## A rung's typeface

`font` names a face from `typeScale.families`, so the rung follows that face wherever you change it.

```yaml
design:
  typeScale:
    families:
      title:
        family: Inter
        fallback: 'system-ui, sans-serif'
    steps:
      display:
        size: '4.5rem'
        lineHeight: 1.05
        weight: 800
        font: title
```

`text-display` does not set the typeface: a heading keeps the `title` face, then `body`. To force a rung's face, read its variable: `font-(family-name:--text-display--font-family)`.

## Using a rung

Each rung writes CSS variables to `:root`, so anything can read `var(--text-h1)`.

```css
:root {
  --text-h1: 3rem;
  --text-h1--line-height: 1.1;
  --text-h1--font-weight: 700;
  --text-h1--letter-spacing: -0.02em;
  --text-h1--font-family: var(--font-title);
}
```

The `text-h1` utility exists once the class appears in a `className` somewhere in your config.

## A narrow-screen size

`below.sm` shrinks a rung on phones, with no `max-sm:` class needed.

```yaml
design:
  typeScale:
    steps:
      display:
        size: 56px
        lineHeight: 1.25
        below:
          sm: { size: 40px, lineHeight: 1.4 } # leading may be left out
```

Below `design.breakpoints.sm` (else `40rem`), the rung takes these values. `sm` is the only breakpoint accepted, in the rung's own units.

## In the export

`sovrium design-system` publishes the ladder as a Type scale section. In the DTCG document each rung is a `typography` token, and a `below.sm` size sits in its `$extensions` under `com.sovrium.design-system`.
