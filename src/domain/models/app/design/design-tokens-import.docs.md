# Importing Design Tokens

> Bring tokens exported from a design tool back into the `design` key: the formats read, what maps where, and how the config is written.

`sovrium design-system import` reads a token file from a design tool and maps it onto your `design` key. Without `--write` it only reports what would change.

```bash
sovrium design-system import tokens.json --config app.yaml               # what would change; writes nothing
sovrium design-system import tokens.json --config app.yaml --write       # write it, then review the diff in git
sovrium design-system import figma-modes/ --config app.yaml --from figma # one Figma Variables file per mode
```

`--json` prints the report as one document.

## Formats it reads

| Source                      | What to pass                                                    |
| --------------------------- | --------------------------------------------------------------- |
| Claude Design system        | `tokens.json`, or the project folder holding it                 |
| Figma Variables (DTCG form) | one file, or a folder of one file per mode                      |
| Tokens Studio, Penpot       | a folder of sets with `$themes.json`, or one file               |
| Style Dictionary            | the source tree                                                 |
| DTCG                        | a document, a `*.resolver.json`, or a folder with a `dark` file |
| CSS custom properties       | `:root` and `.dark` rules, with a Tailwind `@theme` block       |
| `DESIGN.md`                 | the file, with `--from design-md`                               |

The format is detected from the file's shape. `--from` names it when the shape is ambiguous.

## What maps where

Only tokens map. A DTCG file such as this one:

```json
{
  "color": {
    "brand": { "$type": "color", "$value": "#1f6feb" }
  },
  "radius": {
    "card": { "$type": "dimension", "$value": { "value": 12, "unit": "px" } }
  }
}
```

becomes this, once written:

```yaml
design:
  colors:
    brand: '#1f6feb' # the leading color group is dropped
  radius:
    card: 0.75rem
```

Each token is compared with what the app already paints, by value, so `10px` and `0.625rem` count as the same length.

| Token                                                            | Goes to                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| A colour                                                         | `colors`, under its path joined with `-` (a leading `color` group dropped) |
| Its dark value, when it differs from what the app paints in dark | `darkColors`                                                               |
| A length in a radius, spacing or breakpoint group                | `radius`, `spacing` or `breakpoints`                                       |
| A font family under a `font` group                               | `typeScale.families`                                                       |
| A text style named for a rung (`h1`, `body`, `caption`…)         | that rung of the type scale                                                |

Radius and spacing are written in `rem`, except 1000px or more (a pill radius, `9999px`). Breakpoints are written in `px`. It never removes a key, and a second `--write` changes nothing.

:::details How a `DESIGN.md` maps

From a `DESIGN.md`, `colors`, `rounded` and `spacing` map to `colors`, `radius` and `spacing`. The roles `display`, `headline`, `title`, `body` and `label` map to the rungs `display`, `h1`, `h2`, `body` and `caption`. Dark values come from the `.impeccable/design.json` beside it.

:::

:::details What is listed as unmapped

- Every token with no key to go to, with the reason. Nothing is guessed.
- A colour in a space `colors` cannot hold: `oklab()`, `lab()`, `lch()`, `hwb()`, `color()`, or a DTCG space other than sRGB and Oklch with no hex.
- Components. The report counts them and reads their tokens only.
- A `DESIGN.md`'s `components`, `name`, `description` and other keys.

:::

:::details When the import refuses a file

- A file that matches two formats. Name one with `--from`.
- A URL. The import reads local files only and makes no network call; download the file first.

:::

## Writing the config

With `--write`, a YAML or JSON config is patched on its `design` key only, after validation. Comments elsewhere in the file survive; a comment inside `design:` does not.

A TypeScript config is never edited. The resulting `design` goes to a `design.json` beside it, and the command prints the two lines to paste:

```ts
import design from './design.json'

export default {
  name: 'my-app',
  design,
}
```

The sidecar holds your design merged with the import, so replacing the inline `design: { … }` block with `design,` loses nothing.

:::details When the write is refused or goes elsewhere

- An existing `design.json` that does not hold this config's design is refused, never overwritten. Rename it.
- A `design` built with `$ref` is written through it: each change lands in the file that holds it, and the report names that file.
- A `$ref` partial outside the config's folder is refused by name. Move it inside.
- A run with nothing to change writes nothing. Every write goes through a temporary file, so an interrupted run never leaves a half-written config.

:::

## Related reading

- **Design System**: the `design` key and the exports this import reverses.
- **Importing Designed Pages**: bring reworked pages back with `--pages`.
