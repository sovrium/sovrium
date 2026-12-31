# Design System — Custom component-types

> **Feature Area**: Design System — visual-regression coverage of custom primitives
> **Schema**: `src/domain/models/app/pages/components/component-types/custom/`
> **E2E Spec**: `specs/design-system/component-types/custom/_contract.spec.ts`
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The custom category groups the single escape-hatch primitive — `customHTML`.
The primitive renders raw author-supplied HTML verbatim, which means v1
token classes that appear in the author's markup MUST inherit the theming
layer like every other primitive. The snapshot exercises this boundary:
author-supplied `bg-background-raised` / `border-border` / `text-foreground`
utility classes must paint correctly on both modes.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-CUSTOM: customHTML inherits v1 styling for token-bearing markup

**As a** schema author,
**I want to** embed author-supplied HTML in a page via `customHTML` and have v1 utility classes in that markup paint correctly,
**so that** my custom UI escapes the catalog without escaping the design system, and any future theming-layer change is caught before it ships.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design system. The visual contract is locked by `specs/design-system/ui-kit.spec.ts` and `foundations.spec.ts` PNG baselines — if compiled CSS drifts from the locked output, either the snapshot is regenerated (with reviewable diff) or the regression is fixed.**

### Configuration

The reference app (mounted by the spec) contains no theme override. The
`customHTML` primitive lives at `/component-types/custom/custom-html` per
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts):

```yaml
# EXCERPT — see reference-app.ts for the canonical default config
pages:
  - path: /component-types/custom/custom-html
    components:
      - type: customHTML
        content: |
          <div class="rounded-md border border-border bg-card p-4 text-foreground">
            <p class="text-sm font-medium">Author-supplied HTML composed with v1 utility tokens.</p>
            <p class="text-xs text-muted-foreground mt-1">
              The CustomHTML primitive renders raw markup verbatim. When the author
              uses v1 Tailwind tokens, the surface inherits the theming layer like
              every other primitive.
            </p>
          </div>
```

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                      | Status |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-HTML-001   | `customHTML` content using v1 utility classes paints correctly in both light and dark modes    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-REGRESSION | Category rollup: every `custom/` component-type renders v1 styling in both modes via test.step | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/custom/custom-html.ts`
- **Renderer**: `src/presentation/render/registry/interactive-components.ts` (`customHTML` entry)
- **CSS layer**: `src/infrastructure/css/theme/default-theme-layer.ts` — `V1_TOKEN_LAYER`, `ROLE_TOKEN_BRIDGE`, `NEUTRAL_FLOOR_LAYER`
- **Decision**: [DEC-025](../../../decisions.md)
