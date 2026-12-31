# Design System — Field Types · Relational

> **Feature Area**: Design System — visual-regression coverage of relational field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/relational/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/relational/_contract.spec.ts`](../../../../../specs/design-system/field-types/relational/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The relational category contains the three field-types that connect records
across tables: `relationship` (the primary link), `lookup` (a derived display
of a value from a linked record), and `rollup` (an aggregation across linked
records). The contract locks the canonical v1 visual identity of each type — the
display surface a tenant sees when these fields appear in a list, detail page,
or form preview — against committed PNG baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-RELATIONAL: Relational field-types render consistently against v1

**As a** schema author,
**I want to** see relational field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition that
breaks v1 inheritance is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Relational field-types render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `card`) — no new
> schema primitives are introduced.**

### Configuration

Each relational field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const relationshipPage = buildFieldTypePage('relational', 'relationship', {
  testId: 'field-relationship',
  typeName: 'relationship',
  label: 'Customer',
  tagline: 'Links a record to another table with referential integrity (many-to-one).',
  affordance: relationshipAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                                | Criterion                                                                                                                       | Status |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FIELD-RELATIONSHIP-001                                                               | Relationship field display card renders v1-styled name, type badge, tagline, and linked-record affordance in light + dark       | ✅     |
| APP-DESIGN-SYSTEM-FIELD-LOOKUP-001                                                                     | Lookup field display card renders v1-styled name, type badge, tagline, and derived-value affordance in light + dark             | ✅     |
| APP-DESIGN-SYSTEM-FIELD-ROLLUP-001                                                                     | Rollup field display card renders v1-styled name, type badge, tagline, and aggregated-value affordance in light + dark          | ✅     |
| APP-DESIGN-SYSTEM-FIELD-RELATIONAL-REGRESSION                                                          | User can navigate to each `/field-types/relational/{type}` page and see the canonical v1 rendering in both light and dark modes | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                       |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/relational/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                          |
| produces the canonical PNG baselines.                                                                  |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/relational/_contract.spec.ts`](../../../../../specs/design-system/field-types/relational/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/relational/lookup-field.ts`
  - `src/domain/models/app/tables/fields/field-types/relational/relationship-field.ts`
  - `src/domain/models/app/tables/fields/field-types/relational/rollup-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
