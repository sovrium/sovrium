# Design System

> `design` holds the tokens plus what tokens cannot carry (principles, what each colour is for, imagery, the zone map), so a later page follows your rules instead of guessing.

Use when the person asks: "write down our design rules", "say what each colour is for", "the marketing pages should feel different from the app", "which icon set do we use".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  principles: # ordered; printed at the top of every export
    - Restraint over ornament
    - Colour is spent on error, and nowhere else
  colors: { primary: '#4f46e5', signature: '#e11d48' }
  colorRoles:
    signature: { usage: 'One accent per screen, never a fill.', pairsWith: background }
  imagery: { iconSet: lucide }
  zones:
    - { pattern: '/app/*', zone: product }
    - { pattern: 'everything else', zone: marketing }
```

<!-- sovrium:options DesignSchema depth=1 -->

<!-- sovrium:options ImagerySchema -->

<!-- sovrium:options DesignZoneSchema -->

## Constraints

- Each token category is a direct key of `design`, named for the decision it makes, with its own article: **Theme Overview & Colors**, **Baseline & Dark Mode**, **Typography**, **Type Scale**, **Spacing, Radius & Elevation**, **Responsive Design**, **Animations**, **Density** and **Component Styles**. The logo and the voice: **Logo & Voice**. The export: **Exporting the Design System**.
- Refused as unknown properties: a top-level `theme` key, `design.theme` and `design.scales`. Move each member to the `design` key of the same name.
- `colorRoles` says what a colour is for: `usage` (and what it is not for) and `pairsWith`, the token it sits against. A role with a `value` also defines its colour: **Colour Ramps & Roles**.
- Refused: a role name that is not a colour name (kebab-case, starting with a letter); the error names it. A role without a `value` only documents, so its key must name a colour in `design.colors`; the error lists the colours you declared.
- `pairsWith` is not checked, so it can name a platform token you never redeclared.
- `imagery` covers photography, illustration and icons, where tokens cannot reach. `iconSet` names one icon set (a name, not a URL or a package), so every author searches the same one. `imagery` names no file: images are declared where they are used, in pages, records and buckets.
- `zones` maps route patterns to zones. A zone's voice can depart from `design.voice`, and a zone's `pronoun` replaces the app's in the same language.
- Guidance for your own reusable components lives on the template, as `components[].guidance`: `usage` (what it is), `when` (what selects it over its neighbours) and `dont` (the misuse to refuse). All three are optional.
- Tokens from a design tool come back with `sovrium design-system import`: **Importing Design Tokens**. Reworked pages: **Importing Designed Pages**.

## Prove it live

`sovrium validate app.yaml` passes, then `sovrium design-system app.yaml` prints the principles first and the `signature` role with its usage.
