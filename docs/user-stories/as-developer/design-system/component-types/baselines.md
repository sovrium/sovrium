# Design System — Component-Type Baselines

> **Feature Area**: Design System — committed visual and ARIA baselines per component type
> **Schema**: none — the baselines lock what each component type already renders at its default configuration
> **E2E Specs**: `specs/design-system/component-types/baselines.spec.ts`
> **Running them**: the tests skip unless `SOVRIUM_SNAPSHOTS=1`; the baselines are made on the Linux runner

---

## Overview

The doctrine (two kinds of baseline, the gate, the regenerator) is written once, in [Foundations Baselines](../foundations-baselines.md). The categories follow the catalog's own order. Each type is captured alone, inside the wrapper the reference page gives it, so a baseline moves when the component moves and not when the page around it does. The types of a category are read from the reference app, so a type added there joins its baseline set on the next regeneration.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES: Every component type is locked, category by category

**As a** schema author,
**I want to** have every component type's default rendering committed as a structure baseline and as light and dark pixel baselines,
**so that** restyling one type, or a token another type reads, is caught on the type it moved.

### Acceptance Criteria

| Spec ID                                                | Criterion                                                                                                        | Status |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-001        | Every interactive type matches its committed accessible-structure baseline                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-002        | Every form-control type matches its committed accessible-structure baseline                                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-003        | Every data type matches its committed accessible-structure baseline                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-004        | Every layout type matches its committed accessible-structure baseline                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-005        | Every content type matches its committed accessible-structure baseline                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-006        | Every display type matches its committed accessible-structure baseline                                           | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-007        | Every navigation type matches its committed accessible-structure baseline                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-008        | Every overlay type matches its committed accessible-structure baseline at rest                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-009        | Every feedback type matches its committed accessible-structure baseline                                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-010        | Every structural type matches its committed accessible-structure baseline                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-011        | Every specialty type matches its committed accessible-structure baseline                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-TYPES-BASELINES-REGRESSION | Every component type matches its structure baseline and its light and dark pixel baselines, category by category | ✅     |

### Implementation References

- **Spec file**: [`specs/design-system/component-types/baselines.spec.ts`](../../../../../specs/design-system/component-types/baselines.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../../specs/design-system/fixtures/reference-app.ts) — the `/component-types/<category>/<type>` pages
- **Not covered**: the `ai` category, which draws no reference page, and `custom`, which is not a catalog category
