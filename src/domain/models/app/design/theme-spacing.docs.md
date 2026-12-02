# Spacing, Radius & Elevation

> Three ladders that decide how much room things take and how far they sit off the page, plus `code`, the colours of code blocks.

Each step you name becomes a real utility class, so changing the page rhythm later is a one-line edit. All four keys are optional.

```yaml
design:
  spacing:
    section: '5rem'
  radius:
    card: '1rem'
  elevation:
    card: '0 1px 3px rgba(0, 0, 0, 0.08)'
pages:
  - name: Home
    path: /
    components:
      - type: container
        props: { className: 'py-section' }
        children:
          - { type: card, props: { className: 'rounded-card shadow-card' } }
```

Name tokens for their role (`card`), not their look (`subtle`), so they survive a redesign.

## `spacing`

One ladder of lengths in `px` or `rem`. Each name becomes the suffix of every spacing utility: `section` makes `py-section` and `gap-section`.

```yaml
design:
  spacing:
    '0': '0px'
    px: '1px'
    '0-5': '0.125rem'
    '4': '1rem'
    section: '5rem'
```

:::details When a spacing step is refused

- A value that is not one length, such as a class list. Put a reusable class list on `props.className`.
- A name with anything but lowercase letters, digits and hyphens.
- A name that clashes with a display or size keyword: `block`, `inline`, `flex`, `grid`, `table`, `hidden`, `contents`, `full`, `screen`, `auto`, `min`, `max`, `fit`, `svh`, `dvh`, `lvh`, `svw`, `dvw`, `lvw`, `none` and `lh`. A step called `full` would turn `w-full` into that length. Rename it; `block-gap` is fine.
- `xs` to `7xl` and `px` are allowed.

:::

## `radius`

Named corner radii. Each becomes a `rounded-{name}` utility and a `--radius-{name}` variable.

```yaml
design:
  radius:
    base: '0.25rem' # read by Sovrium's own components, with md
    card: '0.75rem'
    button: '0.5rem'
    pill: '9999px'
```

Sovrium's own components read `base` and `md`. Other names are yours to use in a `className`.

:::details When a radius is refused

`DEFAULT` is refused by name. Declare `base` or a named step instead.

:::

## `elevation`

Named `box-shadow` values. Each becomes a `shadow-{name}` utility. `none` draws no shadow and keeps a control's focus ring.

```yaml
design:
  elevation:
    card: '0 4px 6px rgba(0, 0, 0, 0.1)'
    elevated: '0 10px 30px rgba(0, 0, 0, 0.2)'
```

## Code block colours

Code blocks use `github-light` and `github-dark` by default, following the reader's colour scheme. To colour code from your design, map a syntax role to a colour in `design.colors` under `design.code.tokens`.

```yaml
design:
  colors:
    lichen: '#4a6b5c'
    clay: '#9a3b1f'
  darkColors:
    lichen: '#a8b5ad' # used in the dark scheme
    clay: '#f0a487'
  code:
    tokens:
      comment: lichen
      keyword: clay
```

| Role       | What it paints                                                   |
| ---------- | ---------------------------------------------------------------- |
| `comment`  | comments                                                         |
| `keyword`  | keywords, storage words and operators (`export`, `const`, `=>`)  |
| `string`   | strings and regular expressions                                  |
| `constant` | numbers, constants, built-in types and JSON property names       |
| `function` | function, class and other declared names                         |
| `tag`      | tag names in markup and the keys of YAML (`name` in `name: crm`) |
| `variable` | variables and parameters                                         |

A role you leave out keeps the default colour. With `design.code` declared, every token carries a `tok-<role>` class you can target from CSS. The design-system bundle exports the roles too.

:::details When a code colour is refused

- A value that is not a colour name in `design.colors`.
- A colour under 4.5:1 against the code block, or the tint of a highlighted line, in either scheme. The error names the role, the scheme and the ratio. The light block is your `muted` colour; the dark block is near-black. Pick a darker colour, or a lighter `design.darkColors` value.
- `design.codeBlock`, which named a theme, is refused. Use `design.code.tokens`.

:::
