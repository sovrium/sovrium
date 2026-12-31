# US-ADMIN-CONSOLE-BASELINES: The console's structure is locked by ARIA baselines

> **Feature Area**: Admin Console — committed ARIA baselines
> **Snapshot type**: **ARIA** only
> **Schemas**: none — the baselines lock what the console's config already renders (`src/admin/config/pages/**`)
> **E2E Specs**: `specs/admin/console/baselines.spec.ts`
> **Status**: `[x]` Complete — the tests skip by default and run behind `SOVRIUM_SNAPSHOTS=1`; each criterion is green once the Linux regenerator has committed its baseline

---

## Overview

The console declares no `design` of its own and renders on the binary's default, so its pixels are the component types' pixels — already locked by the design-system baselines. It carries no pixel baselines. What is the console's own is its STRUCTURE: which landmarks, headings, rows and labels an operator reaches. That is what these baselines lock.

Only regions whose content is a function of the config are captured: the shell's `Console` navigation and the `main` region of the design-system section's pages. Pages that print the clock, the boot time or the release (the home dashboard, the changelog) are left out — a baseline that moves on every run is noise, not a contract.

---

## US-ADMIN-CONSOLE-BASELINES: Lock the console's navigation and its design-system pages by structure

**As a** console operator,
**I want to** have the console's navigation and its design-system pages committed as structure baselines,
**so that** a rebuild of a page, or a change to the blocks it is made of, that drops, reorders or relabels what I reach is caught before it ships.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                 | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| APP-ADMIN-CONSOLE-BASELINES-001        | The console's navigation matches its committed accessible-structure baseline              | ✅     |
| APP-ADMIN-CONSOLE-BASELINES-002        | Each design-system page's main region matches its committed accessible-structure baseline | ✅     |
| APP-ADMIN-CONSOLE-BASELINES-REGRESSION | The console's navigation and design-system pages match their structure baselines          | ✅     |

---

### Implementation References

- **Spec file**: [`specs/admin/console/baselines.spec.ts`](../../../../../specs/admin/console/baselines.spec.ts)
- **Doctrine**: the gate, the regenerator and what a failure means are written once, in [Foundations Baselines](../../../as-developer/design-system/foundations-baselines.md)
- **Pages captured**: Foundations, Brand and Voice (the fixture declares imagery and a voice so both exist). The Overview is left out because it prints figures that move whenever the catalog does
