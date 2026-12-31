# Design System — Component-types catalog

> **Feature Area**: Design System — visual-regression coverage of every catalog component-type
> **Decision**: [DEC-025](../../../decisions.md)

---

## Overview

The design-system spec tier locks the rendered appearance of the catalog component types against canonical v1 styling: each type, rendered with its **default config** and **no `app.design` override**, keeps its look in light and dark modes. The stories of each category sit beside this file.

## Architectural rules

Every story in this file inherits the rules from [index.md](./index.md) and [DEC-025](../../../decisions.md):

1. No new schema primitives.
2. No per-instance style props.
3. Theming-layer extensions (`V1_TOKEN_LAYER` / `ROLE_TOKEN_BRIDGE` / `NEUTRAL_FLOOR_LAYER`) are the only acceptable lever when a component does not inherit v1 correctly.
4. OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts` are the source of truth.

## Feedback, structural and custom

| Spec ID                                           | Spec file                                                          | Component-type | Status |
| ------------------------------------------------- | ------------------------------------------------------------------ | -------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-PROGRESS-001          | `specs/design-system/component-types/feedback/_contract.spec.ts`   | `progress`     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SKELETON-001          | `specs/design-system/component-types/feedback/_contract.spec.ts`   | `skeleton`     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPINNER-001           | `specs/design-system/component-types/feedback/_contract.spec.ts`   | `spinner`      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-FEEDBACK-REGRESSION   | `specs/design-system/component-types/feedback/_contract.spec.ts`   | (rollup)       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DIVIDER-001           | `specs/design-system/component-types/structural/_contract.spec.ts` | `separator`    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-SPACER-001            | `specs/design-system/component-types/structural/_contract.spec.ts` | `spacer`       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-STRUCTURAL-REGRESSION | `specs/design-system/component-types/structural/_contract.spec.ts` | (rollup)       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-HTML-001       | `specs/design-system/component-types/custom/_contract.spec.ts`     | `customHTML`   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CUSTOM-REGRESSION     | `specs/design-system/component-types/custom/_contract.spec.ts`     | (rollup)       | ✅     |

Reference-app routing convention:
`/component-types/<category>/<type-kebab>` — the kebab transform applies to
`customHTML` → `custom-html`. Component-page composition lives in
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

## Theming contracts of the islands

The visual theming contract of the islands — data tables and data views, display widgets, form controls, forms and chat, navigation, overlays — is specified by the spec files of the same names in each category's directory, beside its `_contract.spec.ts`.
