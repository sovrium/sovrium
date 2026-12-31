# Design System — Field Types · Numeric

> **Feature Area**: Design System — visual-regression coverage of numeric field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/numeric/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/numeric/_contract.spec.ts`](../../../../../specs/design-system/field-types/numeric/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The numeric category contains the six field-types that store or render numeric
values: `currency`, `decimal`, `integer`, `percentage`, `progress`, and
`rating`. The contract locks the canonical v1 visual identity of each type — the
display surface a tenant sees in a list, detail page, or form input — against
committed PNG baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-NUMERIC: Numeric field-types render consistently against v1

**As a** schema author,
**I want to** see numeric field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition that
breaks v1 inheritance on currency formatting, decimal/integer affordances,
percentage symbols, progress bars, or rating stars is caught before it reaches
production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Numeric field-types render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `card`) — no new
> schema primitives are introduced.**

### Configuration

Each numeric field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const currencyPage = buildFieldTypePage('numeric', 'currency', {
  testId: 'field-currency',
  typeName: 'currency',
  label: 'Price',
  tagline: 'A monetary amount with currency code and fixed decimal precision.',
  affordance: currencyAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                             | Criterion                                                                                                                           | Status |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FIELD-CURRENCY-001                                                                | Currency field display card renders v1-styled name, type badge, tagline, and amount-with-currency-code affordance in light + dark   | ✅     |
| APP-DESIGN-SYSTEM-FIELD-DECIMAL-001                                                                 | Decimal field display card renders v1-styled name, type badge, tagline, and decimal-value affordance in light + dark                | ✅     |
| APP-DESIGN-SYSTEM-FIELD-INTEGER-001                                                                 | Integer field display card renders v1-styled name, type badge, tagline, and integer-with-stepper affordance in light + dark         | ✅     |
| APP-DESIGN-SYSTEM-FIELD-PERCENTAGE-001                                                              | Percentage field display card renders v1-styled name, type badge, tagline, and value-with-percent-symbol affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-PROGRESS-001                                                                | Progress field display card renders v1-styled name, type badge, tagline, and progress-bar affordance in light + dark                | ✅     |
| APP-DESIGN-SYSTEM-FIELD-RATING-001                                                                  | Rating field display card renders v1-styled name, type badge, tagline, and star-rating affordance in light + dark                   | ✅     |
| APP-DESIGN-SYSTEM-FIELD-NUMERIC-REGRESSION                                                          | User can navigate to each `/field-types/numeric/{type}` page and see the canonical v1 rendering in both light and dark modes        | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                    |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/numeric/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                       |
| produces the canonical PNG baselines.                                                               |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/numeric/_contract.spec.ts`](../../../../../specs/design-system/field-types/numeric/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/numeric/currency-field.ts`
  - `src/domain/models/app/tables/fields/field-types/numeric/decimal-field.ts`
  - `src/domain/models/app/tables/fields/field-types/numeric/integer-field.ts`
  - `src/domain/models/app/tables/fields/field-types/numeric/percentage-field.ts`
  - `src/domain/models/app/tables/fields/field-types/numeric/progress-field.ts`
  - `src/domain/models/app/tables/fields/field-types/numeric/rating-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
