# Design System — Field Types · Advanced

> **Feature Area**: Design System — visual-regression coverage of advanced field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/advanced/_contract.spec.ts`](../../../../../specs/design-system/field-types/advanced/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The advanced category collects the "specialist" field-types — those that do not
slot cleanly into the textual / numeric / temporal / relational / selection
buckets and instead model concepts like auto-generated identifiers,
interactive triggers, code-as-data, color values, computed values, geographic
points, and free-form JSON. The canonical v1 visual identity of nine types —
`array`, `autonumber`, `button`, `code`, `color`, `count`, `formula`,
`geolocation`, `json` — is locked against committed PNG baselines, one display
card each.

The tenth advanced field-type, `unknown`, is an intentional catch-all (it
validates any `type` literal that is NOT one of the recognized field-types) and
has no canonical visual identity — its rendering depends on whichever
unrecognized type is supplied at runtime — so it is excluded from the
design-system catalog.

## US-DESIGN-SYSTEM-FIELD-TYPES-ADVANCED: Advanced field-types render consistently against v1

**As a** schema author,
**I want to** see advanced field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on tag-pills, autonumber sequences, primary-action
buttons, code blocks, color swatches, count totals, formula expressions, map
pins, or JSON previews is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Advanced field-types render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `card`) — no new
> schema primitives are introduced.**

### Configuration

Each advanced field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const arrayPage = buildFieldTypePage('advanced', 'array', {
  testId: 'field-array',
  typeName: 'array',
  label: 'Tags',
  tagline: 'Stores an ordered list of values with optional item-type and length constraints.',
  affordance: arrayAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                              | Criterion                                                                                                                                         | Status |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FIELD-ARRAY-001                                                                    | Array field display card renders v1-styled name, type badge, tagline, and tag-pill list affordance in light + dark                                | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AUTONUMBER-001                                                               | Autonumber field display card renders v1-styled name, type badge, tagline, and prefix+padded-number affordance in light + dark                    | ✅     |
| APP-DESIGN-SYSTEM-FIELD-BUTTON-001                                                                   | Button field display card renders v1-styled name, type badge, tagline, and primary-action button affordance in light + dark                       | ✅     |
| APP-DESIGN-SYSTEM-FIELD-CODE-001                                                                     | Code field display card renders v1-styled name, type badge, tagline, and monospace code block affordance in light + dark                          | ✅     |
| APP-DESIGN-SYSTEM-FIELD-COLOR-001                                                                    | Color field display card renders v1-styled name, type badge, tagline, and color swatch + hex affordance in light + dark                           | ✅     |
| APP-DESIGN-SYSTEM-FIELD-COUNT-001                                                                    | Count field display card renders v1-styled name, type badge, tagline, and large-numeral + linked-relationship affordance in light + dark          | ✅     |
| APP-DESIGN-SYSTEM-FIELD-FORMULA-001                                                                  | Formula field display card renders v1-styled name, type badge, tagline, and monospace formula expression + result-type affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-GEOLOCATION-001                                                              | Geolocation field display card renders v1-styled name, type badge, tagline, and pin + lat/lng + datum affordance in light + dark                  | ✅     |
| APP-DESIGN-SYSTEM-FIELD-JSON-001                                                                     | JSON field display card renders v1-styled name, type badge, tagline, and pretty-printed JSON preview affordance in light + dark                   | ✅     |
| APP-DESIGN-SYSTEM-FIELD-ADVANCED-REGRESSION                                                          | User can navigate to each `/field-types/advanced/{type}` page and see the canonical v1 rendering in both light and dark modes                     | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                     |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/advanced/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                        |
| produces the canonical PNG baselines.                                                                |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/advanced/_contract.spec.ts`](../../../../../specs/design-system/field-types/advanced/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/advanced/array-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/autonumber-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/button-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/code-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/color-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/count-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/geolocation-field.ts`
  - `src/domain/models/app/tables/fields/field-types/advanced/json-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
