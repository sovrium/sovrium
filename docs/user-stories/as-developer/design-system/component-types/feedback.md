# Design System — Feedback component-types

> **Feature Area**: Design System — visual-regression coverage of feedback primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/feedback/`
> **E2E Spec**: `specs/design-system/component-types/feedback/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The feedback category groups the three "operation-in-progress" primitives —
`progress`, `skeleton`, `spinner`. Each must render its canonical default
config against the v1 OKLCH token layer with **zero `app.design` override**
and produce a stable PNG snapshot in both light and dark modes. Any theming
drift (V1_TOKEN_LAYER edit, ROLE_TOKEN_BRIDGE rewire, renderer change) must
surface as a reviewable `.png` diff on one of the snapshots below.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FEEDBACK: feedback primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `progress`, `skeleton`, and `spinner` primitives in a page and have them render fully styled with the v1 design system,
**so that** my loading-state UI looks finished with zero theme config, and any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
feedback primitive lives at `/component-types/feedback/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs
pages:
  - path: /component-types/feedback/progress
    components:
      - type: progress
        progressValue: 65
        progressMax: 100
        showLabel: true
        progressVariant: bar
        size: default
  - path: /component-types/feedback/skeleton
    components:
      - type: container
        children:
          - type: skeleton
            skeletonVariant: text
            skeletonWidth: '100%'
            skeletonHeight: '1rem'
            animate: false
          # ...two more bars
  - path: /component-types/feedback/spinner
    components:
      - type: spinner
        props:
          className: 'inline-block h-10 w-10 rounded-full border-4 border-border border-t-primary animate-spin'
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                         | Status |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-PROGRESS-001          | `progress` renders the canonical default bar config in both light and dark modes                  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SKELETON-001          | `skeleton` renders the text + rectangular variants in both light and dark modes                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPINNER-001           | `spinner` renders a Tailwind-bordered ring in both light and dark modes                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPINNER-002           | A bare `spinner` occupies a box, paints a mark, and the mark turns                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPINNER-003           | A `spinner` is announced as a status, named by the `label` the author gives it                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPINNER-004           | A `spinner` names itself `spinner` as shadcn/ui does, and stays a status                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FEEDBACK-REGRESSION-2 | An author writes a bare spinner and gets a turning mark that names what it waits for (regression) | 🔴     |

### A bare spinner

`-002` and `-003` mount a bare `{ type: 'spinner' }` on a page of their own and
assert what the engine draws when an author writes the minimum the schema allows:
a box with a size, a mark that turns, and a status a screen reader announces.

The name comes from `props.label`, as in
`{ type: 'spinner', props: { label: 'Loading runs…' } }`. `-003` asserts the
accessible name rather than the `aria-label` attribute, so a renderer may name the
spinner with visually hidden text instead.

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/feedback/{progress,skeleton,spinner}.ts`
- **Renderers**:
  - `src/presentation/render/registry/progress-component.tsx`
  - `src/presentation/render/registry/skeleton-component.tsx`
  - `src/presentation/render/registry/structural-components.tsx` (spinner)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
