# Design System — Foundations Baselines

> **Feature Area**: Design System — committed visual and ARIA baselines on the shadcn anatomy
> **Schema**: none — the baselines lock what the default design already renders
> **E2E Specs**: `specs/design-system/foundations-baselines.spec.ts`
> **Status**: `[x]` Complete — the tests skip by default, behind the snapshot gate described below

---

## Overview

The committed baselines cover the shadcn anatomy per surface: foundations (this file), the component types category by category, theming, the operator console, the templates.

Two kinds of baseline, two jobs:

- **ARIA baselines** (`toMatchAriaSnapshot`, a committed `.aria.yml`) lock STRUCTURE: the landmarks, headings, roles, labels and states a screen reader announces. They live in `@spec` tests and are re-asserted in the `@regression` test.
- **Pixel baselines** (`toHaveScreenshot`, a committed `.png`) lock APPEARANCE, in light and in dark. They live in `@regression` tests only; a `@spec` test stays functional.

Pixel baselines go to the platform surfaces only — foundations, the component types and theming. The operator console and the templates render on the component types already locked, so they get ARIA baselines alone.

**Every baseline-bearing test is behind the snapshot gate**: it runs only when `SOVRIUM_SNAPSHOTS=1` and is skipped otherwise. Baselines are produced on the Linux runner only, never on a developer's machine, so a run on macOS stays green. With the gate on and no baseline committed, the assertion fails and writes nothing.

---

## US-DESIGN-SYSTEM-FOUNDATIONS-BASELINES: The foundations page is locked by structure and pixel baselines

**As a** schema author,
**I want to** have the foundations page's structure and its eight sections' appearance committed as baselines,
**so that** a change to the default tokens or to the CSS pipeline surfaces as a reviewable diff rather than as a page that quietly looks different.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                       | Status |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-001        | The foundations page matches its committed accessible-structure baseline                                                        | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-002        | Every foundation section renders in light and in dark, ready to be pixel-locked                                                 | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-BASELINES-REGRESSION | The foundations surface matches its structure baseline and a pixel baseline of each of its eight sections, in light and in dark | ✅     |

### Implementation References

- **Spec file**: [`specs/design-system/foundations-baselines.spec.ts`](../../../../specs/design-system/foundations-baselines.spec.ts)
- **The gate**: [`specs/fixtures/snapshots.ts`](../../../../specs/fixtures/snapshots.ts) — `SOVRIUM_SNAPSHOTS=1`; a `test.skip`, not a `test.fixme`, because the tests are built and what may be missing is the committed file
- **Reference app**: [`specs/design-system/fixtures/reference-app.ts`](../../../../specs/design-system/fixtures/reference-app.ts) — the `/foundations` page
- **Regenerator**: `.github/workflows/update-snapshots.yml`, dispatched serially (`--workers=1`); it commits everything it wrote under `specs/**/__snapshots__/`. Never `test:e2e:update-snapshots:spec`, and never on macOS
- **A failure with the gate on** is a reviewable diff: accept it by re-dispatching the regenerator on the branch, never by editing a committed baseline by hand
