# Theming — Baselines

> **Feature Area**: Theming — committed visual and ARIA baselines of the kit, default and themed
> **Schema**: none — the baselines lock what `design.colors` already renders
> **E2E Specs**: `specs/theming/baselines.spec.ts`
> **Status**: `[~]` Authored — the tests skip by default; each criterion is green once the Linux regenerator has committed its baseline

---

## Overview

The doctrine is written once, in [Foundations Baselines](../design-system/foundations-baselines.md). One page — `/ui-kit`, the whole prebuilt kit on one surface — rendered twice: on the binary's default and under an app that declares a primary colour. The pair is the point: a theming regression shows as the themed picture moving while the default one holds, or the reverse.

---

## US-THEMING-BASELINES: Theming is locked as a pair, default and themed

**As a** schema author,
**I want to** have the whole kit committed twice — on the default and under a declared primary colour — in light and in dark,
**so that** a change to how `design` reaches the components is caught as a diff on the themed kit.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                           | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| APP-THEMING-BASELINES-001        | The kit matches its committed accessible-structure baseline                                         | ✅     |
| APP-THEMING-BASELINES-002        | A declared primary colour paints the kit's primary button in light and in dark                      | ✅     |
| APP-THEMING-BASELINES-REGRESSION | The kit matches its structure baseline and its pixel baselines, default and themed, in both schemes | ✅     |

### Implementation References

- **Spec file**: [`specs/theming/baselines.spec.ts`](../../../../specs/theming/baselines.spec.ts)
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../specs/design-system/fixtures/reference-app.ts) — `uiKitReferenceApp`, the `/ui-kit` page
