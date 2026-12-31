# Design System — Field Types · Text

> **Feature Area**: Design System — visual-regression coverage of text field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/text/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/text/_contract.spec.ts`](../../../../../specs/design-system/field-types/text/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The text category contains the six field-types that store or render textual
content: `single-line-text`, `long-text`, `rich-text` (Tiptap WYSIWYG), `email`,
`url`, and `phone-number`. The contract locks the canonical v1 visual identity of
each type — the display surface a tenant sees in a list, detail page, or form
input — against committed PNG baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-TEXT: Text field-types render consistently against v1

**As a** schema author,
**I want to** see text field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition that
breaks v1 inheritance on text-input affordances, rich-text toolbars, or
email/url/phone displays is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. Text field-types render exclusively via theme-aware className
> strings on the catalog primitives (`container`, `text`, `card`) — no new
> schema primitives are introduced.**

### Configuration

Each text field-type gets its own dedicated page on the design-system
reference app. The pages are composed from `container` / `text` / `card`
primitives only; the carrier prop is always `props.className`. The full
composition lives at [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const singleLineTextPage = buildFieldTypePage('text', 'single-line-text', {
  testId: 'field-single-line-text',
  typeName: 'single-line-text',
  label: 'Full name',
  tagline: 'A single line of plain text — names, titles, short labels.',
  affordance: singleLineTextAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                          | Criterion                                                                                                                          | Status |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FIELD-SINGLE-LINE-TEXT-001                                                     | Single-line-text field display card renders v1-styled name, type badge, tagline, and single-line input affordance in light + dark  | ✅     |
| APP-DESIGN-SYSTEM-FIELD-LONG-TEXT-001                                                            | Long-text field display card renders v1-styled name, type badge, tagline, and multi-line textarea affordance in light + dark       | ✅     |
| APP-DESIGN-SYSTEM-FIELD-RICH-TEXT-001                                                            | Rich-text field display card renders v1-styled name, type badge, tagline, formatting toolbar, and WYSIWYG editor in light + dark   | ✅     |
| APP-DESIGN-SYSTEM-FIELD-EMAIL-001                                                                | Email field display card renders v1-styled name, type badge, tagline, and email-with-verification-badge affordance in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-URL-001                                                                  | URL field display card renders v1-styled name, type badge, tagline, and link-with-external-icon affordance in light + dark         | ✅     |
| APP-DESIGN-SYSTEM-FIELD-PHONE-NUMBER-001                                                         | Phone-number field display card renders v1-styled name, type badge, tagline, and formatted-phone affordance in light + dark        | ✅     |
| APP-DESIGN-SYSTEM-FIELD-TEXT-REGRESSION                                                          | User can navigate to each `/field-types/text/{type}` page and see the canonical v1 rendering in both light and dark modes          | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-<TYPE>-NNN` row corresponds to one `@spec test(…)`                 |
| in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/text/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                    |
| produces the canonical PNG baselines.                                                            |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/text/_contract.spec.ts`](../../../../../specs/design-system/field-types/text/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage`)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts`
  - `src/domain/models/app/tables/fields/field-types/text/long-text-field.ts`
  - `src/domain/models/app/tables/fields/field-types/text/rich-text-field.ts`
  - `src/domain/models/app/tables/fields/field-types/text/email-field.ts`
  - `src/domain/models/app/tables/fields/field-types/text/url-field.ts`
  - `src/domain/models/app/tables/fields/field-types/text/phone-number-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
