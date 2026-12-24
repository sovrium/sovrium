# Brand colours and font

> Use the business's own colours and typeface across every page of the app.

Use when the person asks: "use my brand colours and font", "make the app look like my brand", "change the main colour to green".

## What it means

Colours and fonts live under `design`. `baseline: extend` keeps the built-in design and changes only what is declared. `primary` colours buttons, links and focus rings; `typeScale.families` sets the faces.

## Config

```yaml
design:
  baseline: extend
  colors:
    primary: '#1f6f50' # buttons, links, focus rings
    accent: '#f2b84b'
    background: '#fbfaf7'
    text: '#1c1917'
  typeScale:
    families:
      body: { family: Inter, fallback: 'system-ui, sans-serif' }
      title: { family: Inter, fallback: 'system-ui, sans-serif', letterSpacing: '-0.02em' }
```

## Engine features

- **Theme Overview & Colors**: the colour names and how a value is refused.
- **Typography**: `families`, `fallback` and web fonts.
- **Baseline & Dark Mode** (`theming/theme-dark-mode`): `darkColors` for the dark scheme.

## Prove it live

`sovrium validate` passes. Every page draws its buttons in `#1f6f50`; `sovrium validate` warns when a muted text colour reads too faintly.

## When they say it's wrong

- "Refused colour `#fff`": write six digits, `#ffffff`.
- "Dark mode looks wrong": add `darkColors` with the same names.
- "My font does not load": a family the engine does not serve needs a `url` and keeps its `fallback`.
