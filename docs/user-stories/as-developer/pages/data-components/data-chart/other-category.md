# Chart Other Category

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts`
> **E2E Specs**: `specs/pages/data-components/data-chart/other-category.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`chartAggregate.limit` and `otherLabel`.

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-OTHER-CATEGORY: Chart Other Category

**As a** developer drawing breakdowns,
**I want to** have a bar or donut that draws its largest categories and folds the rest into one,
**so that** a breakdown of many small parts reads as its main parts and the rest.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                               | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-CHART-OTHER-001 | Draw the largest categories up to the limit and fold the rest into one named category holding their sum | ✅     |
| APP-PAGES-DATA-CHART-OTHER-002 | Draw every category when no limit is set                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts`
- **E2E Spec**: `specs/pages/data-components/data-chart/other-category.spec.ts`

## Regression Tests

| Spec ID                                 | Workflow                                                          | Status |
| --------------------------------------- | ----------------------------------------------------------------- | ------ |
| `APP-PAGES-DATA-CHART-OTHER-REGRESSION` | A manager reads revenue by line as its biggest parts and the rest | `[x]`  |

---

## Coverage Summary

| User Story                                         | Title                | Spec Count       | Status   |
| -------------------------------------------------- | -------------------- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-CHART-OTHER-CATEGORY | Chart Other Category | 2 + 1 regression | Complete |
