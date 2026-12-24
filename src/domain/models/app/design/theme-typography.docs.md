# Typography

> `design.typeScale.families` maps a role to a typeface: family, fallback stack, tracking and web-font loading. The sizes live one article away.

Use when the person asks: "use our brand font", "change the font to Inter", "headings in a serif, text in a sans", "load a Google font".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  typeScale:
    families:
      title: { family: Inter, fallback: 'system-ui, sans-serif', letterSpacing: '-0.02em' }
      body:
        family: Inter
        fallback: 'system-ui, sans-serif' # always pair a url with a fallback
        url: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap'
      mono: { family: 'Fira Code', fallback: 'ui-monospace, monospace' }
```

<!-- sovrium:options FontConfigItemSchema -->

## Constraints

- Each role becomes a `--font-{role}` variable and a `font-{role}` utility. Role names are yours to choose. Sizes and leading live under `design.typeScale.steps`: **Type Scale**.
- `body` sets running text. `title` sets headings; without it, headings use `body`.
- `heading` sets the headings inside a Markdown article. The page's own `h1` to `h6` still follow `title`.
- `mono` replaces Geist Mono for code. `sans` replaces Geist behind `font-sans`.
- Declaring `body` leaves `font-sans` alone, so a serif body never turns `font-sans` serif. An app set in one family everywhere declares it under both `body` and `sans`.
- With no families declared, the app is set in Geist and Geist Mono. Sovrium serves both itself, so no font CDN is contacted.
- A role with a `url` gets the stylesheet link. Pair it with a `fallback`, so text keeps its layout while the font loads. Request several weights in the `url` (`wght@400;600`), or point it at a self-hosted stylesheet with your own `@font-face` rules to keep the request on your origin.
- `weights`, `size` and `lineHeight` on a face decode but do nothing. `sovrium validate` names each one on a `Superseded:` line and exits `0`. Move size, leading and weight to a type-scale step, which `font` ties back to the face: `steps: { body: { size: '1rem', lineHeight: 1.6, weight: 400, font: body } }`. `lineHeight` there is a ratio, not a string; `weight` is one weight, not a list.

## Prove it live

`sovrium validate app.yaml` passes with no `Superseded:` line, and the page's `<head>` links the Inter stylesheet.
