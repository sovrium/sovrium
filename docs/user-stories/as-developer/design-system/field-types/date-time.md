# Design System — Field Types · Date-time

> **Feature Area**: Design System — visual-regression coverage of date-time field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/date-time/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/date-time/_contract.spec.ts`](../../../../../specs/design-system/field-types/date-time/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The date-time category contains the seven field-types that store or render
temporal values: `date`, `datetime`, `time`, `duration`, plus the three
system-managed timestamps `created-at`, `updated-at`, and `deleted-at`.
The contract locks the canonical v1 visual identity of each type — the display
surface a tenant sees in a list, detail page, or form input — against
committed PNG baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-DATE-TIME: Date-time field-types render consistently against v1

**As a** schema author,
**I want to** see date-time field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on date/time formatting, duration affordances, or
the dashed system-timestamp surface is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Date-time field-types render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `card`) — no new
> schema primitives are introduced.**

### Configuration

Each date-time field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const datePage = buildFieldTypePage('date-time', 'date', {
  testId: 'field-date',
  typeName: 'date',
  label: 'Due date',
  tagline: 'A calendar date — deadlines, anniversaries, scheduled days.',
  affordance: dateAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                               | Criterion                                                                                                                          | Status |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FIELD-DATE-001                                                                      | Date field display card renders v1-styled name, type badge, tagline, and ISO-date affordance in light + dark                       | ✅     |
| APP-DESIGN-SYSTEM-FIELD-DATETIME-001                                                                  | Datetime field display card renders v1-styled name, type badge, tagline, and ISO-8601-with-timezone affordance in light + dark     | ✅     |
| APP-DESIGN-SYSTEM-FIELD-TIME-001                                                                      | Time field display card renders v1-styled name, type badge, tagline, and HH:MM:SS affordance in light + dark                       | ✅     |
| APP-DESIGN-SYSTEM-FIELD-DURATION-001                                                                  | Duration field display card renders v1-styled name, type badge, tagline, and h:mm-elapsed-time affordance in light + dark          | ✅     |
| APP-DESIGN-SYSTEM-FIELD-CREATED-AT-001                                                                | Created-at field display card renders v1-styled name, type badge, tagline, and system-managed timestamp affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-UPDATED-AT-001                                                                | Updated-at field display card renders v1-styled name, type badge, tagline, and refresh-marker timestamp affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-DELETED-AT-001                                                                | Deleted-at field display card renders v1-styled name, type badge, tagline, and NULL-or-timestamp affordance in light + dark        | ✅     |
| APP-DESIGN-SYSTEM-FIELD-DATE-TIME-REGRESSION                                                          | User can navigate to each `/field-types/date-time/{type}` page and see the canonical v1 rendering in both light and dark modes     | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                      |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/date-time/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                         |
| produces the canonical PNG baselines.                                                                 |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/date-time/_contract.spec.ts`](../../../../../specs/design-system/field-types/date-time/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/date-time/date-field.ts`
  - `src/domain/models/app/tables/fields/field-types/date-time/datetime-field.ts`
  - `src/domain/models/app/tables/fields/field-types/date-time/time-field.ts`
  - `src/domain/models/app/tables/fields/field-types/date-time/duration-field.ts`
  - `src/domain/models/app/tables/fields/field-types/date-time/created-at-field.ts`
  - `src/domain/models/app/tables/fields/field-types/date-time/updated-at-field.ts`
  - `src/domain/models/app/tables/fields/field-types/date-time/deleted-at-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
