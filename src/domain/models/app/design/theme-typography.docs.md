# Typography

> `design.typeScale.families` maps a role to a typeface: family, fallback stack, tracking and web-font loading. The sizes live one article away.

`design.typeScale.families` names your typefaces. Each role becomes a `--font-{role}` variable and a `font-{role}` utility.

```yaml
design:
  typeScale:
    families:
      title:
        family: Inter
        fallback: 'system-ui, sans-serif'
        letterSpacing: '-0.02em'
      body:
        family: Inter
        fallback: 'system-ui, sans-serif'
      mono:
        family: 'Fira Code'
        fallback: 'ui-monospace, monospace'
```

Role names are yours to choose. Sizes and leading live under `design.typeScale.steps`; see **Type Scale**.

<!-- sovrium:options FontConfigItemSchema -->

## The roles Sovrium reads

- `body` sets running text.
- `title` sets headings. Without it, headings use `body`.
- `heading` sets the headings inside a Markdown article. The page's own `h1` to `h6` still follow `title`.
- `mono` replaces Geist Mono for code.
- `sans` replaces Geist behind `font-sans`.

Declaring `body` leaves `font-sans` alone, so a serif body never turns `font-sans` serif. An app set in one family everywhere declares it under both `body` and `sans`.

With no families declared, the app is set in Geist and Geist Mono. Sovrium serves both itself, so no font CDN is contacted.

## Loading a web font

Give the role a `url` and Sovrium adds the stylesheet link. Always pair it with a `fallback`, so text keeps its layout while the font loads.

```yaml
design:
  typeScale:
    families:
      body:
        family: Inter
        fallback: 'system-ui, sans-serif'
        url: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap'
```

Request several weights in the `url` (`wght@400;600`), or point it at a self-hosted stylesheet with your own `@font-face` rules to keep the request on your origin.

:::details When `sovrium validate` prints `Superseded:`

`weights`, `size` and `lineHeight` on a face decode but do nothing. `sovrium validate` names each one on a `Superseded:` line and exits `0`. Move size, leading and weight to a type-scale step, which `font` ties back to the face:

```yaml
design:
  typeScale:
    families:
      body:
        family: Inter
        fallback: 'system-ui, sans-serif'
    steps:
      body:
        size: '1rem'
        lineHeight: 1.6 # a ratio, not a string
        weight: 400 # one weight, not a list
        font: body
```

:::
