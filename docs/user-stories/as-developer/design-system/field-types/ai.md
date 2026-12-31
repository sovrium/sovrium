# Design System — Field Types · AI

> **Feature Area**: Design System — visual-regression coverage of AI-derived field-types
> **Schema**: `src/domain/models/app/tables/fields/field-types/ai/*.ts`
> **E2E Specs**: [`specs/design-system/field-types/ai/_contract.spec.ts`](../../../../../specs/design-system/field-types/ai/_contract.spec.ts)
> **Decision**: [DEC-025](../../../decisions.md) — zero new schema primitives; customization via `app.design.*` only

---

## Overview

The AI category collects the **derived AI-computed** field-types — field values
produced by the platform's AI pipeline from one or more source fields rather
than entered by hand. Every type in this category shares the same lifecycle
contract (`computeOn`, optional `prompt`, optional `model`, optional
`temperature`) and differs only in the shape of the computed value: a single
category vs. multiple tags vs. structured JSON vs. free-form text vs. a
sentiment score.

The canonical v1 visual identity of all seven AI field-types —
`ai-categorize`, `ai-extract`, `ai-generate`, `ai-sentiment`, `ai-summary`,
`ai-tag`, `ai-translate` — is locked against committed PNG baselines.

## US-DESIGN-SYSTEM-FIELD-TYPES-AI: AI field-types render consistently against v1

**As a** schema author,
**I want to** see AI-derived field-types render identically every time my app
deploys,
**so that** any theme-engine change, compiler tweak, or token redefinition
that breaks v1 inheritance on the AI badge, computed-value previews,
classification pills, tag pills, sentiment indicators, or source-field
provenance footers is caught before it reaches production.

### Source-of-truth acceptance criterion

> **OKLCH tokens declared in `src/infrastructure/css/theme/default-theme-layer.ts`
> (`V1_TOKEN_LAYER`) are the source of truth for the default Sovrium design
> system. AI field-types render exclusively via theme-aware className strings
> on the catalog primitives (`container`, `text`) — no new schema primitives
> are introduced.**

### Configuration

Each AI field-type gets its own dedicated page on the design-system reference
app. The pages are composed from `container` / `text` primitives only; the
carrier prop is always `props.className`. Every AI affordance also shares a
small "AI ·" badge that uses the `bg-primary/10` + `text-primary` token pair
to signal a derived value at a glance. The full composition lives at
[`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts).

```typescript
// EXCERPT — see reference-app.ts for the full composition
const aiCategorizePage = buildFieldTypePage('ai', 'ai-categorize', {
  testId: 'field-ai-categorize',
  typeName: 'ai-categorize',
  label: 'Department',
  tagline:
    'AI-classified single category drawn from a predefined list — derived from source fields.',
  affordance: aiCategorizeAffordance(),
})
```

### Acceptance Criteria

| Spec ID                                                                                                        | Criterion                                                                                                                                                                | Status |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-FIELD-AI-CATEGORIZE-001                                                                      | ai-categorize field display card renders v1-styled name, type badge, tagline, AI badge, category pill, and source-fields footer in light + dark                          | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AI-EXTRACT-001                                                                         | ai-extract field display card renders v1-styled name, type badge, tagline, AI badge, structured-JSON preview, and source-fields footer in light + dark                   | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AI-GENERATE-001                                                                        | ai-generate field display card renders v1-styled name, type badge, tagline, AI badge, generated-text preview, and source-fields footer in light + dark                   | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AI-SENTIMENT-001                                                                       | ai-sentiment field display card renders v1-styled name, type badge, tagline, AI badge, sentiment pill + score, and source-fields footer in light + dark                  | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AI-SUMMARY-001                                                                         | ai-summary field display card renders v1-styled name, type badge, tagline, AI badge, summary preview, and source-fields footer in light + dark                           | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AI-TAG-001                                                                             | ai-tag field display card renders v1-styled name, type badge, tagline, AI badge, tag-pill list, and source-fields footer in light + dark                                 | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AI-TRANSLATE-001                                                                       | ai-translate field display card renders v1-styled name, type badge, tagline, AI badge, translated-text preview + language-pair, and source-fields footer in light + dark | ✅     |
| APP-DESIGN-SYSTEM-FIELD-AI-REGRESSION                                                                          | User can navigate to each `/field-types/ai/{type}` page and see the canonical v1 rendering in both light and dark modes                                                  | ✅     |
| Each `APP-DESIGN-SYSTEM-FIELD-AI-<TYPE>-NNN` row corresponds to one                                            |
| `@spec test(…)` in [`_contract.spec.ts`](../../../../../specs/design-system/field-types/ai/_contract.spec.ts). |
| The `-REGRESSION` row corresponds to the consolidated `@regression` test that                                  |
| produces the canonical PNG baselines.                                                                          |

### Implementation References

- **Spec file**: [`specs/design-system/field-types/ai/_contract.spec.ts`](../../../../../specs/design-system/field-types/ai/_contract.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) (see `buildFieldTypePage` + `ai*Affordance` helpers)
- **Schemas**:
  - `src/domain/models/app/tables/fields/field-types/ai/ai-categorize-field.ts`
  - `src/domain/models/app/tables/fields/field-types/ai/ai-extract-field.ts`
  - `src/domain/models/app/tables/fields/field-types/ai/ai-generate-field.ts`
  - `src/domain/models/app/tables/fields/field-types/ai/ai-sentiment-field.ts`
  - `src/domain/models/app/tables/fields/field-types/ai/ai-summary-field.ts`
  - `src/domain/models/app/tables/fields/field-types/ai/ai-tag-field.ts`
  - `src/domain/models/app/tables/fields/field-types/ai/ai-translate-field.ts`
- **Decision**: [DEC-025](../../../decisions.md)
