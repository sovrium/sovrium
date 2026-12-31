# Design System — Structural component-types

> **Feature Area**: Design System — visual-regression coverage of structural primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/structural/`
> **E2E Spec**: `specs/design-system/component-types/structural/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The structural category groups the two layout-affordance primitives —
`separator` and `spacer`. Each must render its canonical default config
against the v1 OKLCH token layer with **zero `app.design` override** and
produce a stable PNG snapshot in both light and dark modes. The two
primitives are visually subtle but functionally load-bearing: a regression
in `border-border` or `--spacing-*` would ripple to every page that depends
on them.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-STRUCTURAL: structural primitives render v1 styling consistently

**As a** schema author,
**I want to** use the `separator` and `spacer` primitives to compose pages and have them render fully styled with the v1 design system,
**so that** my layout affordances look finished with zero theme config, and any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Configuration

The reference app (mounted by the spec) contains no theme override. Each
structural primitive lives at `/component-types/structural/<type>` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default configs
pages:
  - path: /component-types/structural/separator
    components:
      - type: container
        children:
          - { type: text, element: p, content: 'Section before the divider' }
          - { type: separator, props: { className: 'border-border' } }
          - { type: text, element: p, content: 'Section after the divider' }
  - path: /component-types/structural/spacer
    components:
      - type: container
        children:
          - { type: container, props: { className: 'h-10 bg-card rounded-sm' } }
          - { type: spacer, props: { size: lg } }
          - { type: container, props: { className: 'h-10 bg-card rounded-sm' } }
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                  | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DIVIDER-001 | `separator` renders the canonical default `<hr>` border in both light and dark modes                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DIVIDER-002 | A `separator` names itself `separator` and states its horizontal orientation as shadcn/ui does; a labelled one carries both on the element that holds the `separator` role | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPACER-001  | `spacer` renders the canonical default `size: lg` gap in both light and dark modes                                                                                         | ✅     |

### The separator carries shadcn/ui's names

Reference: shadcn/ui Separator

The rule is named `separator` on `data-slot` and states
`data-orientation="horizontal"`. A labelled separator is one element holding the
`separator` role around two rules and the label, so the name and the orientation
go on that element, where a reader meets the role, and not on the rules inside it.

### Implementation References

- **Schemas**: `src/domain/models/app/pages/components/component-types/structural/{divider,spacer}.ts`
- **Renderer**: `src/presentation/render/registry/structural-components.tsx`
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
