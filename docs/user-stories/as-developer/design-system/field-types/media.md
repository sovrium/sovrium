# Design System — Field Types · Media

> **Feature Area**: Design System — visual-regression coverage of media field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/media/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/media/_contract.spec.ts`](../../../../../specs/design-system/field-types/media/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The media category contains the three field-types that store or reference
binary / external content: `barcode` (encoded identifier values), `single-attachment`
(one uploaded file), and `multiple-attachments` (a list of uploaded files).
The contract locks the canonical v1 visual identity of each type — the display
surface a tenant sees in a list, detail page, or form upload card — against
committed PNG baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-MEDIA: Media field-types render consistently against v1

**As a** schema author,
**I want to** see media field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition that
breaks v1 inheritance on file-upload affordances or barcode displays is caught
before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Media field-types render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `card`) — no new
> schema primitives are introduced.**

### Configuration

Each media field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const barcodePage = buildFieldTypePage('media', 'barcode', {
  testId: 'field-barcode',
  typeName: 'barcode',
  label: 'Product barcode',
  tagline: 'Stores barcode values (EAN, UPC, QR) for inventory and identification.',
  affordance: barcodeAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                           | Criterion                                                                                                                         | Status |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FIELD-BARCODE-001                                                               | Barcode field display card renders v1-styled name, type badge, tagline, and barcode-value affordance in light + dark              | ✅     |
| APP-DESIGN-SYSTEM-FIELD-SINGLE-ATTACHMENT-001                                                     | Single-attachment field display card renders v1-styled name, type badge, tagline, and upload dropzone in light + dark             | ✅     |
| APP-DESIGN-SYSTEM-FIELD-MULTIPLE-ATTACHMENTS-001                                                  | Multiple-attachments field display card renders v1-styled name, type badge, tagline, dropzone, and file chip list in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-MEDIA-REGRESSION                                                          | User can navigate to each `/field-types/media/{type}` page and see the canonical v1 rendering in both light and dark modes        | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                  |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/media/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                     |
| produces the canonical PNG baselines.                                                             |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/media/_contract.spec.ts`](../../../../../specs/design-system/field-types/media/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/media/barcode-field.ts`
  - `src/domain/models/app/tables/fields/field-types/media/single-attachment-field.ts`
  - `src/domain/models/app/tables/fields/field-types/media/multiple-attachments-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
