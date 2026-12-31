# Design System Foundations — Specimens, Not Value Tables

> **Feature Area**: Native Admin Dashboard — the foundations panel of the design-system console
> **Config**: `src/admin/config/pages/design-system/foundations.ts` (the specimens), `src/domain/models/app/design/design-system-service.ts` (the document they project), `src/domain/models/app/design/inherited-tokens.ts` (what an app inherits), `src/domain/models/app/design/logo.ts` + `src/domain/models/app/design/type-scale.ts` (two of the keys the Brand and Foundations panels consume)
> **E2E Specs**: `specs/admin/console/design-system/foundations.spec.ts`
> **Decision**: DEC-086 (the `design` key), ADR-022 amendment A2, ADR-024 (voice and the semantic palette)

---

## Overview

`US-ADMIN-CONSOLE-DESIGN-SYSTEM-CONSOLE` covers the surrounding surface: the sections, the operator's own design, the confidentiality bound. This story is about what the **Foundations** page puts inside it.

### 1. The value a swatch prints is the value it paints

**A design system that lies about its own values is worse than one that is thin.** The correctness criteria (`-010`, `-011`) rank above every richness criterion below them. The DTCG document is **single-mode by design**, so a specimen carries both schemes' values and shows the one being read; a declaration the engine received and cannot map (`inert`, `unmappable`) is disclosed rather than dropped.

### 2. It renders tokens as specimens, not as value tables

|             | What the page draws                                      |
| ----------- | -------------------------------------------------------- |
| Colour      | Every token painted, labels **on** the swatch            |
| Spacing     | **Bars at actual width**                                 |
| Radii       | Real rounded shapes                                      |
| Shadows     | Real elevated cards, though DTCG carries no shadow group |
| Breakpoints | A table of thresholds, inherited ones included           |
| Type        | A specimen sentence per face, and the type ladder        |
| Motion      | Each duration, and each easing curve drawn               |
| Code        | Each syntax role `design.code.tokens` colours            |

Breakpoints are the one family drawn as a table — the library's `data-table` block, columns `Breakpoint` and `Switches at` — because a threshold has no shape to cast; every other family casts its specimen.

The identity half — the mark, the imagery rules, the colour roles and the zone map — is the Brand page's ([`brand.md`](brand.md)). Every fact on both pages comes from `design.logo`, `design.imagery`, `design.colorRoles`, `design.zones`, `design.typeScale`, `design.code` or `design.theme`.

### What must not change

**Zero new component primitives** (DEC-025 Rule #1). Every specimen composes from existing component types. An arbitrary `style` object on a config component IS forwarded to the DOM (`props-builder.ts` strips only `animation` and `style`, and re-attaches `style` merged), which is what makes painting an author-declared token possible without minting a Tailwind utility the candidate corpus has never seen.

**No edit affordance** (`ADMIN-DESIGN-SYSTEM-003`). Specimens are rendered, never editable. The scheme choice (`-073`) is **not** an exception to that: it is a reading preference, and it changes what the reader sees rather than what the app is. Nothing it writes reaches the config — `localStorage.theme` is this browser's, and the operator's declared `design.colorScheme` is documented on this page rather than changed by it.

---

## US-ADMIN-CONSOLE-DESIGN-SYSTEM-FOUNDATIONS: The Foundations Panel Shows the Tokens, and Tells the Truth About Them

**As a** Sovrium operator,
**I want to** see every token rendered as a specimen I can judge on sight, printed — in each scheme — at the value it is actually painting,
**so that** I can trust the page as the statement of what my app ships, rather than reading it against my config to find out where it is wrong.

### The palette in shadcn's names

- `-285` — each swatch is filled with its colour, its labels on the colour itself.
- `-286` — the list is shadcn's eighteen roles in `globals.css` order (ADR-045); an older key with a twin (`background-raised`) shows as the twin (`card`) with the declared value; an extension key with no twin is listed only where the app declares it.
- `-287` — each `*-foreground` is measured against its own fill, and the badge names it.
- `-288` — an app declaring a primary and neither `primary-hover` nor `primary-active` gets both derived from it. Read on the app's own page, where the shades paint.
- `-289` — the dark half prints the shadcn dark default each undeclared colour falls back to (marked `data-design-value-source="platform"`) and measures it; a colour declared light-only keeps its light value in dark (marked `light`).

`-057` asserts a disjunction — a measured ratio, or the one stated reason — and `-289` pins which arm ships. `-280` reads the `card` swatch and holds one claim: never the light value printed or painted as the dark one, on an app declaring nothing.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                                               | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DESIGN-SYSTEM-010                      | A colour specimen prints the value it paints in the scheme it is being read in, in the text a reader can see                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-011                      | Declarations the engine received and discarded (`inert` and `unmappable`) are disclosed, not silently dropped                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-012                      | Every colour token in the document is painted, with its labels on the swatch rather than punched out of it                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-013                      | Spacing renders as bars at the width the token actually measures                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-014                      | Radii render as real rounded shapes at the declared radius                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-015                      | Shadows render as real elevated cards, despite there being no DTCG shadow group                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-016                      | Breakpoints render as thresholds, including the ones the app inherited and never declared                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-017                      | Each declared font face carries a specimen sentence set in that face, in Foundations                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-DESIGN-SYSTEM-063                      | The inherited families shown are the two the runtime ships, `sans` and `mono`, with no serif specimen and no Source Serif named in any stack                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-019                      | A semantic extension role (success, warning, info) is listed only where the app declares it, named beside the value it declares, in both schemes                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-052                      | The type ladder is rendered from the declared `typography` tokens, and an app declaring none is told so by name rather than shown a borrowed ladder                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-053                      | Each colour pair carries its computed WCAG ratio, and the pairs that fail AA are flagged as failing                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-057                      | In the dark scheme every swatch accounts for its contrast: a measured ratio, or the one stated reason there is none                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DESIGN-SYSTEM-280                      | On an app that declares no dark palette, the dark scheme never prints a light value as if it were the dark one, and never paints a swatch with its light value                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-DESIGN-SYSTEM-285                      | Each swatch is filled with its colour, its labels on the colour itself, not a coloured frame around a white card                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-286                      | The colours are listed in shadcn's names and order: background, foreground, card, card-foreground, popover, popover-foreground, primary, primary-foreground, secondary, secondary-foreground, muted, muted-foreground, accent, accent-foreground, destructive, border, input, ring. An older author key shows under its shadcn twin with the value declared, and a retired name is listed only when the app declares it | ✅     |
| ADMIN-DESIGN-SYSTEM-287                      | Each `*-foreground` colour is measured against the colour it sits on, and its badge names that colour; every other colour is measured against the background                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DESIGN-SYSTEM-288                      | An app declaring a primary and no hover or pressed shade gets both derived from that primary (its hue and chroma at another lightness), never the platform's greys                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-289                      | With no dark palette declared, each swatch prints in dark the shadcn default it falls back to, marked as the platform's, and its contrast is measured; a translucent default is inked for how it shows over the scheme's background, so the dark `border` and `input` (white at 10 % and 40 %) take the white ink; a brand colour declared light-only keeps its light value in dark, marked as kept                     | ✅     |
| ADMIN-DESIGN-SYSTEM-066                      | The elevation scale an app SHIPS is cast, including the steps it never declared                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-067                      | Each motion duration is its own named specimen, at the value the export publishes for it                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-068                      | Each easing curve is drawn from its own control points, read off the `easing` token group, so a declared curve draws itself                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-069                      | A contrast ratio names the pairing it was measured against in text a reader can see, not only in an attribute                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-070                      | A token value is copyable through the platform's existing delegated handler, with no second handler and no new island; in the visible scheme block each copy control is at least 24 × 24 px and named after its token and its value ("Copy the hex value of background (#FFFFFF)"), so no two visible copy controls share a name, in English and in French, and shows its icon with no visible text                     | ✅     |
| ADMIN-DESIGN-SYSTEM-307                      | Each swatch copy control lays its icon out as a flex box with the icon at its centre, within a pixel on each axis, through the button recipe itself: the control carries no display override of its own                                                                                                                                                                                                                 | ✅     |
| ADMIN-DESIGN-SYSTEM-303                      | A `*-foreground` colour the app leaves undeclared beside a surface it declares prints, and is measured as, the ink the engine derives and paints for it (a cream `accent` reads `#09090B` on its `accent-foreground` swatch), never the platform default the derived ink replaced                                                                                                                                       | ✅     |
| ADMIN-DESIGN-SYSTEM-071                      | `design.typeScale` is a link rather than a sentence, and no size is disclosed outside the platform ladder                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-DESIGN-SYSTEM-072                      | Foundations heads eight properties, one design key each, in the canvas order (Code after Motion), and each region draws its own landmark                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DESIGN-SYSTEM-073                      | From every design-system page the operator switches the scheme in the account menu (Light, Dark, System), which repaints chrome and app together; no scheme control sits in the header, and the section declares none of its own                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-076                      | The three easing curves every app inherits are drawn, and a declared curve replaces only its own name                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DESIGN-SYSTEM-077                      | Each colour prints in hex as well as oklch, each independently copyable, and each scheme block records whether its hex is a faithful equivalent                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-304                      | A translucent colour's hex carries its alpha as eight upper-case digits (white at 10 % prints `#FFFFFF1A`, never the opaque `#FFFFFF`), in the tokens read and on its swatch; an opaque colour keeps six digits                                                                                                                                                                                                         | ✅     |
| ADMIN-DESIGN-SYSTEM-315                      | A contrast badge sits only on a role meant to be read as text: foreground, each *-foreground, and destructive, never on a surface or a line                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DESIGN-SYSTEM-316                      | A Code section lists each syntax role `design.code.tokens` colours, naming its colour token and showing its colour in light and in dark, and lists no row for a role left to the default colours                                                                                                                                                                                                                        | ✅     |
| ADMIN-DESIGN-SYSTEM-317                      | Without `design.code`, the Code section says code blocks use the default colours and lists no role                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DESIGN-SYSTEM-318                      | A type step declaring `below.sm` is set in the Foundations specimen at its narrow size and leading on a 390 px screen and at its own size on a 1440 px one                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DESIGN-SYSTEM-FOUNDATIONS-REGRESSION   | An operator reads a foundations panel of specimens whose printed values match what they paint                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DESIGN-SYSTEM-FOUNDATIONS-REGRESSION-2 | An operator reads nine headed sections and finds the elevation, motion and type facts their app ships                                                                                                                                                                                                                                                                                                                   | ⏳     |

### One scheme axis, set in the account menu (`-073`)

The operator switches the scheme in the account menu (Light, Dark, System), which repaints chrome and specimens together. The criterion sweeps every design-system page and asserts that no scheme control sits in the header and that the section declares none of its own, because two controls for one axis can disagree. `?scheme=dark|light` is a **deep link only**: it sets that one axis for one request and persists nothing. The rest of the axis is [`console.md`](console.md)'s.

The operator's tokens live under `[data-design-app-scope]`, so a token read goes through `resolvedTokenOn(page, APP_SCOPE, …)`, never through `:root`.

### The swatch ships both schemes, and what that asks of an assertion

The server cannot know a client-side stored theme, so each colour chip renders **two blocks** — `[data-design-scheme="light"]` (`dark:hidden`) and `[data-design-scheme="dark"]` (`hidden dark:block`) — and CSS picks. Each block holds that scheme's notations, its copy scopes, its `data-design-color-gamut` and its contrast badge.

| Idiom that does not discriminate                 | Why                                                                                                        | What to use                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `toContainText` on a chip                        | `textContent` includes `display:none` subtrees, so **both** values are "contained" in **both** schemes     | an `innerText`-based read, plus the **absence** of the other scheme's value |
| a bare `[data-design-contrast="…"]` locator      | matches **two** elements: a strict-mode violation, and `innerText()` of the hidden one is the empty string | `:visible`-scoped, with `toHaveCount(1)` as its own control                 |
| `toHaveCount(0)` on a note hidden in this scheme | the note is in the DOM and hidden, so this fails on a **correct** page                                     | `toBeHidden()`; `toHaveCount(0)` only where the note never ships            |

`-010` therefore asserts that the visible text names this scheme's value and not the other's, in both directions. A scheme choice **writes `localStorage.theme`**, and storage outlives a `startServerWithSchema` reboot within a test, so the `-073` step clears it.

### A swatch accounts for its contrast (`-057`)

> In the dark scheme, a swatch that shows a value accounts for its contrast — a measured ratio, or a stated reason. **Never neither.**

It is copy-agnostic, so it survives a rewrite of the disclosure, and it constrains the two degenerate repairs equally: a panel that hides the failing swatches, and one that shows the excuse unconditionally. **Two fixtures, because one arm alone is satisfiable by a defect**: an app declaring no dark colours, and an app declaring some. A stated reason **names `design.darkColors`**, bare: a disclosure reading only "unavailable" tells an operator they have a problem and not what to do about it.

### The regions of the page (`-072`)

Foundations heads eight properties, one design key each. A group that names a RENDERING rather than a property (`Type scale`, `Surfaces`, `Emphasis`, `Measure`) is not a heading: the type ladder, the emphasis trio and the article specimen sit inside `Type`, and the surface stack inside `Elevation`.

1. **Exactly eight**, asserted as a length.
2. **The headings that name a rendering are asserted ABSENT.**
3. **A landmark per region** — the role table, the data series and the monochrome state vocabulary in Colour; the type ladder; the density demo; the radius ladder; the elevation stack; the durations and the easing curves; the syntax roles; the breakpoint list. Without it, empty headed sections pass.

The state vocabulary beside the data series is ADR-024's rule made visible: state reads by glyph and wording, and only error carries colour. `-067` and `-076` own the motion VALUES (three durations, three curves); `-072` only asserts both halves are on the page.

### Which oracle each criterion can use

`--shadow-*`, `--duration-*` and `--ease-*` are registered in `@theme` blocks, Tailwind v4 drops a theme variable no generated utility references, and nothing on Foundations uses such a utility, so all three read back as `''` from the live cascade.

| Family   | Reaches the export?                                   | Oracle used                                   |
| -------- | ----------------------------------------------------- | --------------------------------------------- |
| Duration | Yes — `document.duration` merges the inherited table  | The export (`-067`)                           |
| Easing   | A declared curve is an `easing` token, four numbers   | The token's control points (`-068`)           |
| Shadow   | Never — `-015` asserts `not.toHaveProperty('shadow')` | None; `-066` claims disclosure and scale only |

- `-066` asserts that every step is present, that each CASTS a real shadow rather than printing its string, and that the ends of the scale differ. Value fidelity is `-015`'s, for the declared case.
- **The ramp is three steps, and the motion ladders are three each.** A step earns its place by naming a situation a surface is in — resting on the page, anchored to a trigger, floating free of it. `-066`, `-067` and `-076` enumerate the names rather than counting them, so admitting a fourth is a deliberate edit.
- `-076` covers the inherited curves and the override ordering, and asserts the inherited curves DIFFER from one another rather than asserting their values. `-068` covers the declared case: a declared curve draws _itself_, not a hand-drawn path that looks plausible.

### The platform ladder, shown as the platform's (`-052`)

_Never tell an operator they declared something they did not._ For an app that declares no scale, the page draws the platform ladder **under a sentence stating the app declares none**, beside a link to `design.typeScale`. An app declaring `design.typeScale.families` and no `steps` has declared no ladder, and is told so: families are their own layer.

The criterion asserts **both halves, and neither alone is sufficient**:

1. The absence disclosure and the `design.typeScale` link are present, with `[data-design-type-step]` at count 0 so no DECLARED step is fabricated. The platform rows carry a separate hook, `data-design-platform-step`.
2. The rows print what the utilities **actually resolve to**.

**The oracle is computed style, by necessity.** Nothing readable in the config, the export or the cascade can say what `text-base` resolves to; the only honest source is a real element carrying the real utility. Two clauses stop that oracle being circular: each row must carry the utility CLASS, and must carry **no inline `font-size`**. A further clause — the computed sizes must be as many distinct values as there are rungs, and must ascend — catches a ladder that lists a scale while rendering every row identically.

The platform half binds `GET /api/admin/design-system/type-ladder`, whose rows carry `step`, `utility`, `sizePx` and `leadingPx`. The declared half reads the `typography.*` rows of `GET /api/admin/design-system/tokens?group=typography`, which publish `fontSize` and `lineHeight` (`ADMIN-DESIGN-SYSTEM-FACETS-020`): a page has no string operations to cut a composite value apart. The row's `leaf` is the step's own name, so the page writes `text-$record.leaf` (DEC-117). The elevation ramp is `?group=shadow`, whose rows carry the inherited steps and the operator's overrides merged (`ADMIN-DESIGN-SYSTEM-FACETS-004`). `-071` asserts the **absence** of any size disclosed outside the rungs, with a positive control ahead of it, because an absence is satisfied trivially by a section that renders nothing.

### Hex beside oklch, and the colour a hex cannot honestly name (`-077`)

1. **The expectation is computed, never transcribed.** The spec converts oklch → Oklab → LMS → linear sRGB → gamma-encoded bytes from the published matrices. Importing the helper would make the spec agree with the implementation while both were wrong.
2. **Each notation is independently copyable.** The delegated handler reads a scope's FIRST `[data-copy-target]`, so two values under one scope is one copyable value and one decoration.
3. **The hex is rendered UPPERCASE and the spec compares without case-folding**, because the case is part of the decision.
4. **An out-of-gamut colour never gets a hex**: a faithful hex, or a disclosure that there is none, never a clamped value presented as an equivalence. That side is pinned in `src/domain/kernel/color/color-contrast.test.ts`, not at E2E level: every notation `ColorValueSchema` admits is sRGB, so no app-declared colour reaches the state.

### Which roles stay neutral is shown, not explained (`-019`)

Every semantic role an app declares is drawn as a swatch that names itself and prints its own resolved value. The page states no rationale for the restraint: the console shows facts about the operator's app.

### The copy affordance costs no island (`-070`)

`copyCodeScript` (`src/presentation/render/page/page-body-scripts.tsx`) is a delegated `document` click handler keyed on three generic selectors — a `[data-code-copy-scope]` ancestor, a `[data-copy-code]` button, and a `[data-copy-target]` payload — so the affordance is markup the config surface emits. `-070` asserts that MARKUP contract rather than the clipboard, which a new island would satisfy equally well, and pins the payload to the VALUE rather than the name.

### The contrast pairing is visible (`-069`)

What makes a ratio actionable is what it was measured AGAINST. `-069` asserts the VISIBLE text and compares it against `data-design-contrast-against` on the same element, which keeps it a disclosure criterion rather than a second copy of `-053`'s computation.

### Implementation References

- **Testid convention**, one hook per specimen so a spec can pair what is painted with what is printed: `design-system-swatch-{token}`, `design-system-spacing-{token}`, `design-system-radius-{token}`, `design-system-shadow-{token}`, `design-system-font-{category}`, `design-system-state-{moment}`. Breakpoints carry no per-specimen hook: they are drawn as a table inside the `[data-design-breakpoint-list]` wrapper, so a spec reads a threshold through the row whose `Breakpoint` cell names it. Author `data-testid` wins over the renderer default. `[data-design-scheme="light"|"dark"]` on the two blocks inside each chip is an attribute, because it identifies a state rather than a specimen; the scheme blocks are what force `:visible` scoping and `innerText` reads throughout.
- **Painting an author-declared token**: a runtime-composed `bg-${name}` never enters the candidate corpus and is dropped from the compiled CSS with no error. Use an inline `style`, which survives; if any _literal_ new Tailwind class is introduced, `bun run build:css-assets` must be re-run.
- **Shadows cannot read the document**: the export emits no `shadow` group on purpose (a malformed DTCG `shadow` is a lie a conformant tool acts on). The specimen reads the per-step provenance in `$extensions`.
- **Clear space is PROSE and stays prose on screen**: `design.logo.clearSpace` is a string, because a charter expresses clear space RELATIVE to the mark. `-051` asserts the declared sentence appears verbatim and never a computed offset. `minWidth` IS a dimension, so it is printed as its value.
- **There is NO inherited type scale**: `inherited-tokens.ts` deliberately carries no typography table, because adding one would change the DTCG export contract for every app.
- **The contrast utility** is `src/domain/kernel/color/color-contrast.ts`. The spec computes its own expectation from the published WCAG formula rather than importing it (`-053`).

### Not specified here

- An **inherited** type ladder, in the sense of an `INHERITED_TYPOGRAPHY_TOKENS` table: `-052`'s ladder reports what the Tailwind utilities resolve to, read off real rendered elements, and it publishes no token.
- Declaring a colour in `oklch()`: `ColorValueSchema` (`src/domain/models/app/design/colors.ts`) admits hex, `rgb()` and `hsl()` notations.
- The component-type and field-type catalogue, documented by `sovrium docs components`.
