# Spacing, Radius & Elevation

> Three ladders that decide how much room things take, how round corners are, and how far things sit off the page.

Use when the person asks: "more space between sections", "rounder corners on the cards", "a softer shadow under the cards", "make the buttons pill-shaped".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  spacing: { '0': '0px', px: '1px', '4': '1rem', section: '5rem' }
  radius:
    base: '0.25rem' # read by Sovrium's own components, with md
    card: '0.75rem'
    pill: '9999px'
  elevation:
    card: '0 1px 3px rgba(0, 0, 0, 0.08)'
pages:
  - name: home
    path: /
    components:
      - type: container
        props: { className: 'py-section' }
        children:
          - { type: card, props: { className: 'rounded-card shadow-card' } }
```

## Constraints

- Each step you name becomes a real utility class, so changing the page rhythm later is a one-line edit. All three keys are optional.
- Name tokens for their role (`card`), not their look (`subtle`), so they survive a redesign.
- `spacing` is one ladder of lengths in `px` or `rem`. Each name becomes the suffix of every spacing utility: `section` makes `py-section` and `gap-section`.
- `radius` names corner radii. Each becomes a `rounded-{name}` utility and a `--radius-{name}` variable. Sovrium's own components read `base` and `md`; other names are yours to use in a `className`.
- `elevation` names `box-shadow` values. Each becomes a `shadow-{name}` utility. `none` draws no shadow and keeps a control's focus ring.
- Code block colours: **Code Block Colours**.

## Constraints on refused steps

- Refused: a spacing value that is not one length, such as a class list. Put a reusable class list on `props.className`.
- Refused: a spacing name with anything but lowercase letters, digits and hyphens.
- Refused: a spacing name that clashes with a display or size keyword: `block`, `inline`, `flex`, `grid`, `table`, `hidden`, `contents`, `full`, `screen`, `auto`, `min`, `max`, `fit`, `svh`, `dvh`, `lvh`, `svw`, `dvw`, `lvw`, `none` and `lh`. A step called `full` would turn `w-full` into that length. Rename it; `block-gap` is fine.
- Allowed spacing names: `xs` to `7xl`, and `px`.
- Refused: a radius named `DEFAULT`. Declare `base` or a named step instead.

## Prove it live

`sovrium validate app.yaml` passes, then the card on `/` has 0.75rem corners and the section 5rem of vertical padding.
