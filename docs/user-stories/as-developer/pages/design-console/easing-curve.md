# Plotting an Easing Token

> **Feature Area**: Pages — the declaration that draws a motion token
> **Schema**: `src/domain/models/app/pages/components/component-types/display/swatch.ts` (`variant: curve`)
> **E2E Specs**: `specs/pages/design-console/easing-curve.spec.ts`
> **Decision**: ADR-024 (the design system this component describes)

---

## Overview

Motion is the one design family a console describes in words and never shows. A duration is a number and reads fine as one; a curve is a shape and does not. `cubic-bezier(0.3, 0, 0.1, 1.1)` and `cubic-bezier(0.4, 0, 1, 1)` are four digits apart on the page and opposite in the hand, and no operator has ever chosen between them by reading them.

A `swatch` carrying `variant: curve` plots one curve, and prints its value on request.

### Why the curve is a VARIANT, and not a type of its own

Both kinds of declaration answer "draw me this design token", which is one question and earns one kit entry. What differs is only what a token of that kind looks like when drawn: a colour is a chip, a curve is a plot.

The variant is doing real work, though, and is not decoration. A colour swatch's three flags — `showHex`, `showOklch`, `contrastAgainst` — are all questions about a **colour**, and a bezier answers none of them: it has no hexadecimal, no lightness ordinate, and nothing to sit against. `showValue` and `size` run the other way. Each set is inert under the other variant, which the shared struct cannot refuse and the documentation therefore has to say.

The deeper difference is what the reader does with the output. A colour swatch is **read** — the notation is taken away and pasted somewhere. A curve is **looked at**. So the drawing is the whole of it, and `showValue` is the option.

### `token` names a curve, or is one

Two accepted forms:

- **A name** — `enter`, or the custom property it is emitted as (`--ease-enter` / `--sv-ease-enter`). It resolves through the four inherited platform curves merged under whatever `design.motion.easings` declares, so a page drawing `enter` draws what the app currently moves on.
- **A `cubic-bezier(x1, y1, x2, y2)` literal** — admitted, where a literal `#6b7f5e` is refused on a swatch.

The asymmetry is deliberate. A hex is a **snapshot of** a token and goes silently wrong the moment the ramp it was copied from is retuned. Four control points are not a snapshot of anything: they **are** the curve, so no indirection is left to drift. It is also the only way to draw a curve the app does not declare — the `ease-out` a page is contrasting its own `emphasized` against.

### An unknown name is refused at boot, and the swatch's is not

A COLOUR swatch reports an unresolvable token at render time, on the stated ground that a closed union would refuse a token that exists. That ground is real for colours and absent here, and the difference is the **namespace** rather than the taste: `--sv-*` colour properties are emitted from ramps, colour roles and engine defaults, and no single table in the config enumerates them. Easing names have exactly two sources — the four inherited curves and the keys of `design.motion.easings` — and there is no third. The typo is therefore decidable offline, which is what `sovrium validate` is for.

A curve is also the case where a render-time report is worst. The component's whole output is a drawing, so an unresolved token leaves an empty box — and an empty box on a page of four curves reads as _"this one is linear"_, a specific and wrong belief about how the app moves.

A written-out `cubic-bezier(...)` is checked rather than trusted: four control points that do not parse, or whose x ordinates leave `0..1`, describe a timing function every browser rejects, so the app would move on its fallback while the page drew the curve the author was told about. The y ordinates are deliberately unbounded — a curve that overshoots is a real easing and the platform ships one (`emphasized` peaks at `1.1`).

### `size` is one number

Both bezier ordinates are normalised progress — time across, output up — so plotting in a non-square box scales the two axes differently and shows a curve steeper or flatter than the one the app runs. The distortion is invisible, because the result still looks like a plausible easing, which is why the shape refuses to express it rather than documenting a caution.

### What a motion page looks like

```yaml
pages:
  - name: Motion
    path: /motion
    components:
      - type: swatch
        variant: curve
        token: enter
        label: Enter
        showValue: true
        size: 96
      - type: swatch
        variant: curve
        token: cubic-bezier(0.4, 0, 0.2, 1)
        label: Material standard
```

### It is catalogued and styleable, under one entry

The curve adds no catalogue row of its own, which is the point of expressing it as a variant: `swatch` is already published under `display`, and a mode does not earn a second index entry. It is **styleable** through that type: the drawing is an engine-owned element with a `root`, so `design.components['swatch']` is a real slot rather than the no-op that earns `command-palette` its exemption.

The plot is a **static SVG that mounts no island**. It must stay one: a chart library on this path would arrive as an island chunk, and every page documenting a duration would start paying for it.

---

## US-PAGES-DESIGN-CONSOLE-EASING-CURVE: Showing the Curves an App Moves On

**As a** developer or operator documenting a Sovrium app's design system,
**I want to** plot an easing token as a drawing beside its value,
**so that** the team choosing between two curves can see the difference instead of reading four digits — and so the plot stays true when the token moves, because it is derived from the token rather than traced once.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                         | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DESIGN-PRIMITIVES-010 | Each curve should be drawn from its own control points, so four inherited curves draw four shapes | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-011 | The resolved `cubic-bezier(...)` should be printed only when it is asked for                      | ✅     |
| APP-PAGES-DESIGN-PRIMITIVES-012 | A token that names no curve should be refused at BOOT, and one that does should boot              | ✅     |

### Implementation References

- **The type**: `display/swatch.ts`, registered in that directory's barrel, in `allComponents`, and in the hand-written `ComponentTypeSchema` mirror. `variant: curve` selects the plot. The retired `easing-curve` spelling is answered by `retired-types.ts`, which names this destination rather than letting an old config fall through to the accepted-values list.
- **The refusal needs `app.design`**, so it cannot live on the component's own schema. It is in `src/domain/models/app/design/design-console-component-validation.ts`, bundled into `AppSchema`'s existing final `Schema.filter` rather than added as a new link — each extra link pushes TypeScript's inference depth in the one place the codebase documents as fragile, where the failure is `App` collapsing to `never`.
- **The inherited curve names are derived**, from the `ease-*` keys of `DEFAULT_SCALE_VALUES` (`design/default-design.generated.ts`), so the set gains a curve the moment the default design does.
- **Renderer**: `easing-curve-component.tsx`, reached from the `swatch` dispatcher in `design-components.tsx`. The drawing is an SVG cubic path whose control points are derived from the resolved curve — `APP-PAGES-DESIGN-PRIMITIVES-010` recovers the four ratios from the path's own endpoints, so any plot geometry passes and a hardcoded path does not.
