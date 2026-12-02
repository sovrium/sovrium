# Component Styles

> `design.components` adds your classes to every instance of an engine component type (parts, variants and states), layered over Sovrium's recipe or replacing it, under a focus-ring floor that outranks both.

`props.className` restyles one component. `design.components` restyles every instance of a type, so no call site gets missed.

```yaml
design:
  components:
    button:
      parts:
        root: rounded-none tracking-tight # every button in the app
```

Four layers apply in order, and a later one wins a conflict: Sovrium's recipe, then `design.components`, then the instance's `props.className`, then the focus-ring floor.

The keys are engine component types (`button`, `table`, `dialog`, `input`…). Your own templates under the top-level `components` key are not styled from here.

<!-- sovrium:options ComponentStyleSchema -->

:::details When a `design.components` entry is refused

- A key that is not an engine type, such as `buton:`. Fix the spelling; the error names the key.
- `customHTML` and `command`, which draw no element of their own to style. Style your own markup instead.
- A class list holding `url(`, `image-set(`, `attr(`, `expression(` or `@import` inside an arbitrary value. Other arbitrary values (`bg-[oklch(0.7_0.1_250)]`) are fine. Put images in `imagery`.

:::

## `parts`

Every type has a `root`. A composite type names its inner elements too.

```yaml
design:
  components:
    table:
      parts:
        root: border-2
        header: uppercase tracking-wide
        cell: font-mono
```

Within one part, classes layer in order: `parts`, then the active `variants` entry, then a matching `states` entry. In a scaled control (`design.density.controls: scaled`), spacing classes are measured in the control's own unit.

| Key                                | Parts beyond `root`                                                                                                                                                                                                                                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `carousel`, `gallery`              | `grid`, `card`, `cover`, `body`                                                                                                                                                                                                                                                              |
| `code`                             | `frame`, `caption`, `copy`                                                                                                                                                                                                                                                                   |
| `dropdown-menu`, `navigation-menu` | `content`, `item`                                                                                                                                                                                                                                                                            |
| `event-calendar`                   | `event`, `day`, `dayNumber`, `columnHeader`, `toolbar`                                                                                                                                                                                                                                       |
| `file-preview`                     | `stage`, `toolbar`                                                                                                                                                                                                                                                                           |
| `form`                             | `title`, `description`, `body`, `label`, `input`, `submit`, `error`, `summary`                                                                                                                                                                                                               |
| `kpi`                              | `value`                                                                                                                                                                                                                                                                                      |
| `language-switcher`                | `link`                                                                                                                                                                                                                                                                                       |
| `list`                             | `list`, `item`, `title`, `subtitle`, `meta`                                                                                                                                                                                                                                                  |
| `markdown`                         | the prose parts, plus `frame`, `sidebar`, `navGroup`, `navGroupLabel`, `navLink`, `menuButton`, `toc`, `tocLinkActive`, `article`, `articleHeader`, `articleActions`, `articleLinks`, `lastUpdated`                                                                                          |
| `select`                           | `trigger`, `label`, `icon`, `list`                                                                                                                                                                                                                                                           |
| `sidebar`                          | `inner`, `nav`, `groupLabel`, `link`, `badge`                                                                                                                                                                                                                                                |
| `stepper`                          | `rail`, `step`, `panel`, `footer`                                                                                                                                                                                                                                                            |
| `table`                            | `caption`, `header`, `row`, `cell` with rows written in `tableRows`; `chip` only, on a table bound with `dataSource`                                                                                                                                                                         |
| `tabs`                             | `list`, `panel`                                                                                                                                                                                                                                                                              |
| `text`, `record-field`             | the prose parts: `heading1`, `heading2`, `heading3`, `paragraph`, `listItem`, `list`, `table`, `link`, `quote`, `image`, `codeBlock`, `inlineCode`, `codeFrame`, `codeCaption`, `codeCopy`, `lead`, `callout`, `calloutInfo`, `calloutNote`, `calloutTip`, `calloutWarning`, `calloutDanger` |
| `toc`                              | `linkActive`                                                                                                                                                                                                                                                                                 |

Any other type has `root` only.

:::details When a part name is refused

A part the type does not have is refused, under `parts`, `variants` and `states` alike. The error names every offender and the parts that exist:

```text
design.components.code.parts.copyButton: copyButton is not a part of code. Its parts are: root, frame, caption, copy.
```

Variant names are not checked: a variant the type never draws is accepted and styles nothing.

:::

## `elements`

Only `text` takes `elements`. It styles every `text` drawn as a given element, wherever it sits.

```yaml
design:
  components:
    text:
      elements:
        h2: mt-12 tracking-tight
```

A `text` with no `element` is drawn as a `span`. One with `format: markdown` takes the prose parts instead. The `elements` entry applies after `parts.root` and before the variant and states.

:::details When `elements` is refused

- `elements` on any type but `text`.
- A key other than `p`, `span`, `h1` to `h6`, `label`, `pre`, `kbd`, `blockquote` or `code`. The error lists the valid keys.

:::

## `variants` and `states`

Each type has its own variants: a `button` has seven, a `separator` none. Write states without their prefix; Sovrium adds it.

```yaml
design:
  components:
    button:
      variants:
        destructive: { root: border-2 }
      states:
        hover: { root: bg-neutral-800 } # not hover:bg-neutral-800
        disabled: { root: opacity-40 }
```

Other prefixes combine with the state: `md:bg-neutral-800` under `hover` becomes `hover:md:bg-neutral-800`.

- `current` styles the link to the page being read, in a sidebar, a navigation menu or a breadcrumb: `states: { current: { link: bg-primary-subtle } }`.
- `invalid` applies while the form shows the value as refused. An empty required field is not invalid until a submission is refused.
- `focus` fires on any focus; `focusVisible` only on keyboard focus.

States the renderer decides, such as `loading` or `pressed`, cannot be styled here.

:::details When a state entry is refused

A class that repeats the state's own prefix (`hover: { root: 'hover:bg-neutral-800' }`) is refused, since it would produce no CSS. Drop the prefix.

:::

## `replace`

Your classes merge over the recipe: `p-8` beats the recipe's `p-4`, and the rest is kept. `replace: true` drops the recipe's look instead. It keeps the focus floor and what the component needs to work, such as a `sidebar`'s rail and drawer or `tabs` with `layout: fill`.

## Articles: `markdown`

`markdown` styles every markdown article in the app, inline or from a content collection, with the prose parts and the reading-frame regions. A page's own `markdown.classes` wins on that page only.

```yaml
design:
  components:
    markdown:
      parts:
        heading2: mt-12 text-2xl
```

## The focus ring you cannot remove

A `button`, `input`, `textarea` and `link` you style keep a visible keyboard focus indicator, even if you write `ring-0`. An outline you draw yourself with `focus-visible:outline-*` is kept.

A `link` marks keyboard focus with an underline beside the focus ring, and that underline gives way. A `focus-visible:` text-decoration class you write on the instance, or in `design.components.link` (its `focusVisible` state), removes it, and the ring still marks the link.

:::details Where the focus floor applies

- Only on those four types, on the `root` part, and only once you declare an entry for the type.
- It merges after both `design.components` and `props.className`. On a `button`, `input` and `textarea` the ring holds against either. On a `link` only the underline gives way, and only to a text-decoration class under `focus-visible:`.

:::

## Ramps and colour roles

A ramp is an ordered lightness ladder. A role points into it, with an optional `dark` value.

```yaml
design:
  ramps:
    neutral:
      '50': 'oklch(0.985 0 0)'
      '500': 'oklch(0.56 0 0)'
      '950': 'oklch(0.14 0 0)'
    info:
      '50': neutral-50 # a step can name another ramp's step
      '500': neutral-500
  colorRoles:
    background:
      value: neutral-50
      dark: neutral-950 # omitted means the same in both modes
      usage: The page ground. Never a fill on a control.
```

Declare only the steps you use. A role with a `value` defines its token, so it need not be in `design.colors`.

<!-- sovrium:options RampSchema -->

<!-- sovrium:options ColorRoleSchema -->

:::details When a ramp or role value is refused

- A reference to a step that does not exist. The error lists the ramps that do.
- Anything but one colour: a hex, or one complete `rgb()`, `hsl()` or `oklch()` call with nothing after it.
- `var()` and `color-mix()`, which no export or contrast check can resolve. Reference a ramp step instead.

:::

## One badge style everywhere

`design.badgeForm` draws every coloured option badge (grid status chips, list badges, kanban badges) as `filled` (the default) or `outline-dot`, a transparent chip with a coloured dot.

```yaml
design:
  badgeForm: outline-dot
```
