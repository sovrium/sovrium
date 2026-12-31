# Design-Console Page Components

> **Feature Area**: Pages — the component types that document a design system
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/specimen.ts`, `.../layout/card.ts`, `.../interactive/badge.ts`, `.../display/swatch.ts`
> **E2E Specs**: `specs/pages/design-console/primitives.spec.ts`
> **Decision**: ADR-022 amendment A3 (the specimen bound), ADR-024 (the design system these components describe)

---

## Overview

A design system that cannot be shown is a design system nobody follows. These page components are how a Sovrium app documents its own — in config, like every other page.

| Declaration               | Draws                                                        |
| ------------------------- | ------------------------------------------------------------ |
| `card variant: scoped`    | A boundary: its children are painted by the app's own design |
| `swatch`                  | One colour token, its notations, and optionally its contrast |
| `swatch variant: curve`   | One easing token, plotted as a static SVG                    |
| `badge variant: contrast` | A WCAG ratio between two colours, and whether it passes      |
| `specimen`                | One component, beside the config literal that produced it    |
| `card variant: specimen`  | The stage a drawn component sits on                          |

Only two of those are types of their own. The rest are **variants of types an app already had**, so a reader looking for "the box with a border" meets one kit entry rather than four.

They are **platform components, not admin furniture.** The design-system console is their first consumer, not their owner: any app may declare them, and an app documenting its own kit for its own team is the same use case one level out. That is also why their specs boot an ordinary page rather than the console — a spec that could only run inside the console would stop covering them the day the console changed shape.

### A design boundary exists because one page has to render two design systems

A design-system console shows its own chrome — sidebar, breadcrumb, props tables, the furniture a reader navigates with — and the operator's design, which is the subject being examined. Without a boundary the two are one cascade, so either the console restyles itself every time the operator changes a token (and becomes unreadable exactly when it is most needed), or the specimens are drawn in the console's colours and show the operator somebody else's design.

Scoping at the PAGE level cannot express that, because the two alternate down a single page. So the boundary is a component: furniture outside, drawn subject inside.

The boundary declares **no field of its own**, and that is the contract rather than an omission. A prop letting an author choose which design applies inside would make it a theme switcher — a second, weaker `design.zones`, which already answers "which register does this route belong to" and answers it for a whole route rather than one subtree. It is a `card` carrying `variant: scoped`, drawn BARE: see `-038` below for why a boundary that paints anything is a defect rather than a style choice.

### A `swatch` takes a token NAME, never a colour

A swatch fed `#6b7f5e` shows a colour that was true when it was typed and goes silently wrong the moment the operator retunes the ramp it was copied from. Fed `brand-500` or `--primary`, it shows what the app currently paints. That is the whole component.

The field is a plain string rather than a closed union of the declared token names because the set is not fixed — `design.ramps` is an open record and an operator adds steps, so a union would refuse a token that exists. An unresolvable name is a **render-time** fact the swatch reports, not a decode-time error, for the same reason a missing image is not a config error.

### The custom-property name is shadcn's — `-039`, `-040`

Shadcn's names are canonical (ADR-045). A custom-property token — on `swatch.token`, `swatch.contrastAgainst`, and a contrast badge's `foreground` and `background` — is named the way shadcn names it and the way every stylesheet in the app reads it: `--primary`, `--background`, `--foreground`, `--muted-foreground`, `--chart-1` … `--chart-5`, `--sidebar-primary` and the rest of the `--sidebar-*` family. It resolves to the operator's `design.colors` value for that role first, then to the shipped default (`-039`).

A `--sv-<role>` spelling is refused when the app is read, with the offending token and shadcn's name for it (`-040`). This is the one name a swatch refuses at boot rather than reporting at render: whether a ramp step exists depends on config, but whether a name starts with `--sv-` is decidable from the string alone.

`showHex` and `showOklch` are two flags rather than one format choice because they answer different questions. An author pasting into a design tool wants hex; an author reasoning about lightness across a ramp wants oklch, where the first number IS the lightness and the steps of a well-built ramp are evenly spaced in it. A page showing both puts the mapping in front of the reader.

### A contrast badge measures; it does not decorate

Both operands are required and there is no default pairing: a badge that guessed its own background would report a ratio against a colour the author never named, and a legibility verdict is only useful if the reader can tell exactly what was compared.

`threshold` picks the bar, not the measurement. The ratio is a fact; whether it PASSES depends on which level you hold it to — AA is 4.5:1 and AAA is 7:1 at normal body-text size. The **large-text thresholds are deliberately not offered**: a design token is documented once and then used at whatever size an author reaches for, so grading it at the lenient bar would certify a pair that fails wherever it is most read.

A failing pair says so rather than omitting the badge. A badge that only rendered on success leaves the reader unable to tell a failure from a missing badge.

### `specimen` declares the drawing and the snippet once

A kit page that writes its example twice — once as config for the renderer, once as a fenced string for the reader — has two sources of truth for one fact, and they drift on the first edit. The reader then copies a snippet that does not produce the thing above it, which is worse than no snippet at all. So `component` is declared once and both the rendering and the snippet are projections of it.

`annotations` label **parts**, using the same vocabulary `design.components` uses, so an anatomy diagram and a styling override speak one language. A coordinate-based callout would drift the moment the component reflowed, and would teach a reader a vocabulary they cannot use anywhere else.

`showProvenance` draws, per part, which of the three resolver layers contributed each class — Sovrium's recipe, the operator's `design.components` block, or the locked accessibility floor. That is the question a merged class string cannot answer.

### What a kit page looks like

```yaml
components:
  - type: card
    variant: scoped
    children:
      - type: swatch
        token: brand-500
        label: Brand
        showHex: true
        showOklch: true
        contrastAgainst: --background
      - type: badge
        variant: contrast
        foreground: --foreground
        background: --background
        threshold: AA
      - type: specimen
        showSnippet: true
        showProvenance: true
        annotations:
          - part: root
            label: The button itself
          - part: icon
            label: Optional leading mark
        component:
          type: button
          label: Save changes
```

The scoped card is what keeps the three drawn things in the app's own design while the page around them stays in the console's.

### The specimen refusal is a safety line, and it is depth-independent

A specimen is a **preview frame**, and ADR-022 A3 clause 2 says a preview frame may carry no write path. A `form` emits a live submit control unconditionally — create branch and update branch alike, whether or not it declares a `dataSource` — so drawing one inside a specimen would put a working write control on a read-only page.

Two properties of the refusal are load-bearing:

- **It is refused at DECODE time, not skipped at render time.** A page that silently drew nothing would leave an author believing their kit was complete.
- **It applies at ANY depth.** The hazard is the frame, not the outermost element: a form nested three levels inside a card is the same live write control. A top-level-only check passes that config and ships the button.

`specimen` also refuses **itself**, for a different reason worth separating: nesting is not unsafe, it is unbounded. Each level projects its snippet from the literal below it, so a two-level specimen's snippet contains a specimen and nothing in the shape stops it. Each refusal carries its own sentence — one sentence pasted across N refusals goes false on all N together, and no reader can tell which one it stopped describing.

### They are catalogued, not hidden

`specimen` and `field-specimen` sit in the `specialty` category, so the catalogue and `design.components` both carry them. That is a consequence of the derivation rather than a separate choice: the catalogue reads each category's barrel, so registering a type IS cataloguing it. It is also the right outcome — the console draws these components, and an operator reading the kit index has to be able to find the things the kit itself is made of.

The variants add no catalogue entries, which is the point of expressing them as variants: `card`, `badge` and `swatch` were already published, and a mode does not earn a second index row.

---

## US-PAGES-DESIGN-CONSOLE-PRIMITIVES: Documenting a Design System in Config

**As a** developer or operator building a Sovrium app,
**I want to** declare page components that draw my tokens, measure my contrast, and show a real component beside the config that produced it,
**so that** the design system my team is asked to follow is a page they can open — one that stays true when the tokens move, because it reads them rather than repeating them.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                           | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DESIGN-PRIMITIVES-002 | A `swatch` should print a token’s value in both notations, resolved from the ramp                                   | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-003 | A swatch should print NEITHER notation unless it is asked for                                                       | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-026 | A `source: cascade` swatch paints its OWN node, from the live variable                                              | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-005 | A `specimen` should draw the component AND the literal that produced it, from one declaration                       | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-006 | A specimen should attribute each part’s classes to the layer that contributed them                                  | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-007 | A specimen carrying a write path should be refused at BOOT, naming the decision                                     | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-008 | The same refusal should apply to a write path nested inside the drawn component                                     | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-009 | The same page should boot when the specimen draws a type it MAY draw                                                | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-034 | A `card` declaring `variant: scoped` should scope the design to itself, and no other card should                    | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-038 | A `card` declaring `variant: scoped` should be a BARE boundary, carrying none of the card surface                   | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-035 | A `card` declaring `variant: specimen` should stage its children and pass its authored identity through untouched   | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-036 | A `badge` declaring `variant: contrast` should state the ratio and the verdict, and no other badge should be graded | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-037 | A `swatch` should draw a token, plotting an easing one as a static SVG that mounts no island                        | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-039 | A `swatch` and a contrast `badge` should resolve a shadcn custom-property name, the operator’s value first          | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-040 | A retired `--sv-*` token name on a `swatch` or a contrast `badge` should be refused, naming the shadcn replacement  | ✅     |

#### `-034` through `-038` dispatch on `variant`

These criteria are separate from the `specimen` ones because they reach their renderer bodies by a different dispatch: the `card` and `badge` renderers branch on `variant`, where the registry is keyed by `type`.

Each carries a DISCRIMINATING control on the same page: a plain `card` that is not a boundary and has no stage, and a `variant: status` badge that is graded nothing. Without them a renderer that ignored `variant` altogether would satisfy the positive halves and turn every card in every app into a design boundary.

`-037`'s island assertion is what keeps the easing plot a static SVG. A sibling page carrying a `select` supplies the positive control, so the assertion cannot pass on a build that emits no island marker at all.

Four older spellings are refused, each naming its replacement:

| Refused          | Written as                  |
| ---------------- | --------------------------- |
| `token-swatch`   | `swatch`                    |
| `easing-curve`   | `swatch` `variant: curve`   |
| `contrast-badge` | `badge` `variant: contrast` |
| `design-scope`   | `card` `variant: scoped`    |

`specimen` and `field-specimen` are types of their own because neither fits on a display type: a specimen projects a config literal beside a drawing and refuses a write path at any depth; a field-specimen resolves a field type into the real form control and reports its fidelity.

#### `scoped` is a boundary, so it paints nothing — `-038`

The scope re-declares the documented app's colours, radii, shadows and spacing for everything inside it. A border, a ground or padding on the boundary itself would therefore draw a frame around every preview in the documented app's own colours, so the scoped card is a plain wrapper.

Only `scoped` is bare; `specimen` keeps the card surface (the stage a component is drawn ON is meant to read as a surface) and `bubble` keeps its own recipe. `-038` asserts both beside the claim. Its positive control — an ordinary card that DOES carry its card ground, its ring and non-zero padding — keeps the absence assertions from passing on a page whose stylesheet failed to load.

### Implementation References

- **Schemas**: `specimen.ts` and `field-specimen.ts` under `src/domain/models/app/pages/components/component-types/specialty/`, registered in that directory's barrel and in `component-types/index.ts`. The rest are variants on `layout/card.ts`, `interactive/badge.ts` and `display/swatch.ts`; `card` was already in `CONTAINER_TYPES`, which is what lets a scoped card hold the children it paints. The four retired spellings are answered by `retired-types.ts`, which names the public destination rather than letting an old config fall through to the accepted-values list.
- **The refusal lives in a LEAF module.** `specimen-refusal.ts` imports nothing but `effect`, and is read both by the type that declares the field and by the barrel that builds the union the field points at — two modules already in an import cycle with each other. A leaf has no initialization order to get wrong, so a decode-time safety property cannot go quiet because a module was entered from a different direction.
- **`specimen.component` points at a union built in `component-types/index.ts`, not at `ComponentSchema`.** Reaching sideways for the page union would make `pages/components/index.ts` run halfway through the barrel's own initialization and read `allComponents` before it exists.
- **The union is referenced, never inlined**: it is one `$defs` entry of the published `app.json`.
- **Contrast**: `measureContrast` / `formatContrast` in `src/domain/kernel/color/color-contrast.ts` grade at normal body-text size and understand hex, `rgb()`, `oklch()`, `white` and `black`.
- **Renderers**: `src/presentation/render/registry/design-components.tsx`, spread into `COMPONENT_REGISTRY` under three keys — `swatch`, `specimen` and `field-specimen`. The contrast body lives in the same module and is dispatched from `interactive-components.ts`; the boundary and the stage are branches of `card` in `structural-components.tsx`.
- **The variants**: `layout/card.ts` (`variant: scoped` | `specimen` | `bubble`), `interactive/badge.ts` (`variant: contrast`, beside `status`), and `display/swatch.ts` (`variant: curve` beside the colour default). The variant dispatch lives in the renderers, not the registry: `structural-components.tsx` branches `card`, `interactive-components.ts` branches `badge`, and `design-components.tsx` dispatches `swatch` to whichever of the two bodies the variant names.
- **Scope- and variant-specific keys are INERT, not refused.** All four shapes of a `card`, both modes of a `badge`, and both of a `swatch` share one open struct, and `buildComponentUnion` has no per-branch refinement hook — so "required only under this variant" is not expressible in the schema. A `side` on a `specimen` card decodes cleanly and does nothing; a contrast badge missing its `foreground` reports `unresolved` at render rather than guessing.

---

## `swatch.source` — two kinds of token

A swatch either resolves its token to a value at render time, or paints from the live variable. A resolved value does not follow the page's scheme.

A `design.ramps` step has no custom property, so a swatch over one has nothing in the cascade to read; a colour role has one, and follows the scheme.

So there are two genuinely different kinds of token and the string does not say which — `token` is deliberately an open string, because `design.ramps` is an open record.

| `source`            | Reads                                     | Right for                               |
| ------------------- | ----------------------------------------- | --------------------------------------- |
| `literal` (default) | `design.ramps`, `design.colors` at render | a ramp step — the only thing that works |
| `cascade`           | the CSS custom property                   | a role token, which follows the scheme  |

`literal` is the default: a ramp step resolves under it, where `cascade` would paint an unresolvable `var()`. `-026` asserts both halves — the cascade swatch follows the scheme, and the one beside it resolves once.

An unresolvable name under `cascade` is a **render-time** fact rather than a decode error, for the same reason `token` is not a closed union: the set is not fixed.
