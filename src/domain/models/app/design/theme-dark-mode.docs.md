# Baseline & Dark Mode

> What the app looks like before you style anything, and what it looks like at night: `baseline`, `darkColors` and `colorScheme`.

Three keys set your starting point: whether the prebuilt components come styled, what the palette becomes in dark mode, and which scheme a first-time visitor sees.

```yaml
design:
  baseline: extend
  colorScheme: system
```

## `baseline`

`extend`, the default, gives the prebuilt components Sovrium's look (bordered cards, filled buttons, focus rings) and layers your tokens on top. `replace` starts from an unstyled floor. Start with `extend`: a `props.className` still overrides any single default.

## `darkColors`

`darkColors` gives a token its dark-mode value. No component needs a `dark:` class.

```yaml
design:
  colors:
    background: '#ffffff'
    card: '#f8fafc'
    foreground: '#0f172a'
    muted-foreground: '#64748b'
    primary: '#4f46e5'
  darkColors:
    background: '#0f172a'
    card: '#1e293b'
    foreground: '#f8fafc'
    muted-foreground: '#94a3b8'
    primary: '#818cf8' # lighter, to read on a dark background
```

A token you leave out keeps its light value in both schemes. That suits a brand accent, and is usually wrong for anything named `background` or `foreground`. A surface kept light also keeps its light foreground. Check contrast in both palettes.

:::details When a dark colour does nothing

A name declared only in `darkColors` gets no utility. Declare it in `colors` first, then give it its dark value here.

:::

## `colorScheme`

The scheme a first-time visitor gets: `light`, `dark` or `system` (the default, following the operating system). A design meant to stay light declares it:

```yaml
design:
  colorScheme: light
```

A visitor's own choice always wins on later visits. Under `system`, an open page follows the operating system when it changes, until the visitor chooses. An app without `darkColors` uses the engine's default dark palette. The scheme is applied before the page renders, so a dark-first app never flashes white.

## The switch

Put a `theme-toggle` in your header to let visitors choose. Their choice overrides `colorScheme`.

```yaml
pages:
  - name: Home
    path: /
    components:
      - type: container
        element: header
        props: { className: 'flex items-center justify-between p-4' }
        children:
          - { type: text, element: span, content: 'Acme' }
          - { type: theme-toggle }
```

Without a toggle the app follows `colorScheme` forever. A single-palette design should then set `colorScheme: light` or `dark`.
