# Design System — Field Types · Selection

> **Feature Area**: Design System — visual-regression coverage of selection field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/selection/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/selection/_contract.spec.ts`](../../../../../specs/design-system/field-types/selection/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The selection category contains the four field-types that store choices from
a predefined option list: `checkbox` (boolean on/off), `single-select` (one
value from a list), `multi-select` (zero or more values from a list), and
`status` (a workflow state from a status list). The contract locks the canonical
v1 visual identity of each type — the display surface a tenant sees in a
list, detail page, or form input — against committed PNG baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-SELECTION: Selection field-types render consistently against v1

**As a** schema author,
**I want to** see selection field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on checkbox marks, option pills, status indicators,
or the dropdown chrome is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Selection field-types render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `card`) — no new
> schema primitives are introduced.**

### Configuration

Each selection field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const checkboxPage = buildFieldTypePage('selection', 'checkbox', {
  testId: 'field-checkbox',
  typeName: 'checkbox',
  label: 'Newsletter opt-in',
  tagline: 'A boolean on/off flag — preferences, confirmations, simple toggles.',
  affordance: checkboxAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                               | Criterion                                                                                                                      | Status |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-FIELD-CHECKBOX-001                                                                  | Checkbox field display card renders v1-styled name, type badge, tagline, and boolean check-mark affordance in light + dark     | ✅     |
| APP-DESIGN-SYSTEM-FIELD-SINGLE-SELECT-001                                                             | Single-select field display card renders v1-styled name, type badge, tagline, and single-choice affordance in light + dark     | ✅     |
| APP-DESIGN-SYSTEM-FIELD-MULTI-SELECT-001                                                              | Multi-select field display card renders v1-styled name, type badge, tagline, and multi-tag affordance in light + dark          | ✅     |
| APP-DESIGN-SYSTEM-FIELD-STATUS-001                                                                    | Status field display card renders v1-styled name, type badge, tagline, and workflow-state-indicator affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-SELECTION-REGRESSION                                                          | User can navigate to each `/field-types/selection/{type}` page and see the canonical v1 rendering in both light and dark modes | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                      |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/selection/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                         |
| produces the canonical PNG baselines.                                                                 |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/selection/_contract.spec.ts`](../../../../../specs/design-system/field-types/selection/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/selection/checkbox-field.ts`
  - `src/domain/models/app/tables/fields/field-types/selection/single-select-field.ts`
  - `src/domain/models/app/tables/fields/field-types/selection/multi-select-field.ts`
  - `src/domain/models/app/tables/fields/field-types/selection/status-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
