# Theme Overview & Colors

> Named colour tokens, how each one becomes a CSS custom property and a Tailwind utility, and the two rules a palette is decoded against.

Use when the person asks: "use our brand colours", "make the buttons green", "change the background colour", "the grey text is too light to read".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  colors:
    primary: '#3b82f6' # Sovrium's own buttons and links read it
    accent: '#f59e0b'
    background: '#ffffff' # every page is painted in it
    text: '#0f172a'
    muted: '#f1f5f9'
    muted-foreground: '#64748b' # 4.5:1 or more on background
    border: '#e2e8f0' # every plain border class
```

## Constraints

- Each name becomes a `--color-{name}` variable and the `bg-{name}`, `text-{name}` and `border-{name}` utilities.
- Sovrium's own components read the conventional names (`primary`, `background`, `text`, `muted`), so declaring those restyles the shipped interface.
- Refused: a name that is not lowercase kebab-case, such as `brandPrimary` or `brand_2`. Write `brand-primary`.
- Refused: a value that is not one colour. Write a 6- or 8-digit hex, or one `rgb()`, `rgba()`, `hsl()`, `hsla()` or `oklch()` call with nothing after it. A 3-digit hex such as `#fff` is refused; write `#ffffff`.
- `border` colours every plain `border` class. Set `colors.border` and `darkColors.border` to restyle every card and divider. A colour class such as `border-primary` still wins.
- `primary`, `secondary`, `accent`, `muted`, `card`, `popover` and `destructive` get a `-foreground` when you leave it out: white if white reaches 3:1 against the colour, else near-black.
- The sidebar's primary and ring follow `primary`, `primary-foreground` and `ring` unless you declare the `sidebar-*` roles.
- Every page is painted in `background` (`darkColors.background` in dark mode), down to the bottom of the window. Dark values: **Baseline & Dark Mode**.
- Every page links one stylesheet compiled for your app, holding only the component types your config uses and the classes it writes. The operator console at `/_admin` gets the complete set.

## Constraints on the subtle ink

- `text-foreground-subtle` is derived per scheme from your `background` and `muted-foreground`. It reaches 4.5:1 on `background` and stays no louder than your muted ink. A `foreground-subtle` you declare is used as written.
- If your `muted-foreground` reads under 4.5:1 on `background`, the subtle ink is pushed toward black or white until it does, so it ends up louder than your muted ink. `sovrium validate` prints one `Warning:` line per scheme with the colour, the ratio and which way to move it. The config still passes. Give the muted ink more contrast.
- The ratio is checked on `background` only, not on a `card`, `muted` or `sidebar` surface.
- A translucent `background` or `muted-foreground` (alpha below 1, `transparent`, an 8-digit hex) keeps the default subtle ink.

## Prove it live

`sovrium validate app.yaml` passes with no `Warning:` line, and a page's buttons now paint in `#3b82f6`.
