# Design Token Mapping

> Where `sovrium design-system import` puts each imported token in the `design` key, in which unit, and what it lists as unmapped.

Use when the person asks: "why did my Figma colour not come across", "where did the imported radius go", "which tokens were skipped", "why is the radius in rem now".

## Operation

No operation ships for this: run `sovrium design-system import <file> --config app.yaml` and read its report.

## Config

A DTCG file holding `color.brand` (`#1f6feb`) and `radius.card` (`12px`) becomes, once written:

```yaml
design:
  colors:
    brand: '#1f6feb' # the leading color group is dropped
  radius:
    card: 0.75rem # 12px, written in rem
```

## Constraints

- Only tokens map. Each token is compared with what the app already paints, by value, so `10px` and `0.625rem` count as the same length.
- A colour goes to `colors`, under its path joined with `-` (a leading `color` group dropped).
- Its dark value goes to `darkColors`, when it differs from what the app paints in dark.
- A length in a radius, spacing or breakpoint group goes to `radius`, `spacing` or `breakpoints`.
- A font family under a `font` group goes to `typeScale.families`.
- A text style named for a rung (`h1`, `body`, `caption`…) goes to that rung of the type scale.
- Radius and spacing are written in `rem`, except 1000px or more (a pill radius, `9999px`). Breakpoints are written in `px`.
- From a `DESIGN.md`, `colors`, `rounded` and `spacing` map to `colors`, `radius` and `spacing`. The roles `display`, `headline`, `title`, `body` and `label` map to the rungs `display`, `h1`, `h2`, `body` and `caption`. Dark values come from the `.impeccable/design.json` beside it.

## Constraints on unmapped tokens

- Every token with no key to go to is listed with the reason. Nothing is guessed.
- Listed: a colour in a space `colors` cannot hold: `oklab()`, `lab()`, `lch()`, `hwb()`, `color()`, or a DTCG space other than sRGB and Oklch with no hex.
- Listed: components. The report counts them and reads their tokens only.
- Listed: a `DESIGN.md`'s `components`, `name`, `description` and other keys.

## Prove it live

`sovrium design-system import tokens.json --config app.yaml --json` prints the report as one document: the changes it would write to `design`, and each unmapped token with its reason.
