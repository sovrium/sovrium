# Theme Overview & Colors

> Named colour tokens, how each one becomes a CSS custom property and a Tailwind utility, and the two rules a palette is decoded against.

`design.colors` names your colours. Each name becomes a `--color-{name}` variable and the `bg-{name}`, `text-{name}` and `border-{name}` utilities.

```yaml
design:
  colors:
    primary: '#3b82f6'
    secondary: '#8b5cf6'
    accent: '#f59e0b'
    background: '#ffffff'
    text: '#0f172a'
    muted: '#64748b'
    muted-foreground: '#94a3b8'
```

Sovrium's own components read the conventional names (`primary`, `background`, `text`, `muted`), so declaring those restyles the shipped interface.

:::details When a colour is refused

- A name that is not lowercase kebab-case, such as `brandPrimary` or `brand_2`. Write `brand-primary`.
- A value that is not one colour: a 6- or 8-digit hex, or one `rgb()`, `rgba()`, `hsl()`, `hsla()` or `oklch()` call with nothing after it. A 3-digit hex such as `#fff` is refused; write `#ffffff`.

:::

## Roles you get for free

- `border` colours every plain `border` class. Set `colors.border` and `darkColors.border` to restyle every card and divider. A colour class such as `border-primary` still wins.
- `primary`, `secondary`, `accent`, `muted`, `card`, `popover` and `destructive` get a `-foreground` when you leave it out: white if white reaches 3:1 against the colour, else near-black.
- The sidebar's primary and ring follow `primary`, `primary-foreground` and `ring` unless you declare the `sidebar-*` roles.
- Every page is painted in `background` (`darkColors.background` in dark mode), down to the bottom of the window.

## The subtle ink

`text-foreground-subtle` is derived per scheme from your `background` and `muted-foreground`. It reaches 4.5:1 on `background` and stays no louder than your muted ink. A `foreground-subtle` you declare is used as written.

:::details When `sovrium validate` warns about the subtle ink

If your `muted-foreground` reads under 4.5:1 on `background`, the subtle ink is pushed toward black or white until it does, so it ends up louder than your muted ink. `sovrium validate` prints one `Warning:` line per scheme with the colour, the ratio and which way to move it. The config still passes. Give the muted ink more contrast.

- The ratio is checked on `background` only, not on a `card`, `muted` or `sidebar` surface.
- A translucent `background` or `muted-foreground` (alpha below 1, `transparent`, an 8-digit hex) keeps the default subtle ink.

:::

## A design, end to end

```yaml
design:
  baseline: extend
  colorScheme: system
  colors:
    primary: '#6366f1'
    background: '#ffffff'
    foreground: '#0f172a'
  darkColors:
    background: '#0f172a'
    foreground: '#f8fafc'
  typeScale:
    families:
      body: { family: Inter, fallback: 'system-ui, sans-serif' }
    steps:
      body: { size: '1rem', lineHeight: 1.6 }
  spacing:
    section: '5rem'
  radius:
    card: '0.75rem'
```

Every page links one stylesheet compiled for your app. It holds only the component types your config uses and the classes it writes, so a component you never place adds nothing. The operator console at `/_admin` gets the complete set.

## Related reading

- **Design System**: every key of `design`, the logo, voice and zones, and the export.
- **Baseline & Dark Mode**: `baseline`, `colorScheme` and `darkColors`.
- **Typography** and **Type Scale**: faces and the type ladder.
- **Spacing, Radius & Elevation**: `spacing`, `radius`, `elevation` and code block colours.
- **Component Styles**: `components`, `ramps`, `colorRoles` and `badgeForm`.
