# Baseline & Dark Mode

> What the app looks like before you style anything, and what it looks like at night: `baseline`, `darkColors` and `colorScheme`.

Use when the person asks: "add a dark mode", "let visitors switch to dark", "the app should always be light", "start from a blank style".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  baseline: extend # the default: the prebuilt components come styled
  colorScheme: system # what a first-time visitor sees
  colors: { background: '#ffffff', foreground: '#0f172a', primary: '#4f46e5' }
  darkColors:
    background: '#0f172a'
    foreground: '#f8fafc'
    primary: '#818cf8' # lighter, to read on a dark background
pages:
  - name: home
    path: /
    components:
      - type: container
        element: header
        children: [{ type: text, element: span, content: Riverside Studio }, { type: theme-toggle }]
```

## Constraints

- `baseline: extend`, the default, gives the prebuilt components Sovrium's look (bordered cards, filled buttons, focus rings) and layers your tokens on top. `replace` starts from an unstyled floor. Start with `extend`: a `props.className` still overrides any single default.
- `darkColors` gives a token its dark-mode value. No component needs a `dark:` class.
- A token you leave out of `darkColors` keeps its light value in both schemes. That suits a brand accent, and is usually wrong for anything named `background` or `foreground`. A surface kept light also keeps its light foreground. Check contrast in both palettes.
- A name declared only in `darkColors` gets no utility. Declare it in `colors` first, then give it its dark value.
- An app without `darkColors` uses the engine's default dark palette.
- `colorScheme` takes `light`, `dark` or `system` (the default, following the operating system). A design meant to stay light declares `colorScheme: light`.
- A visitor's own choice always wins on later visits. Under `system`, an open page follows the operating system when it changes, until the visitor chooses.
- The scheme is applied before the page renders, so a dark-first app never flashes white.
- A `theme-toggle` lets visitors choose; their choice overrides `colorScheme`. Without a toggle the app follows `colorScheme` forever, so a single-palette design should set `colorScheme: light` or `dark`.

## Prove it live

`sovrium validate app.yaml` passes; on `/`, click the toggle: the page turns `#0f172a`, and a reload keeps the dark scheme.
