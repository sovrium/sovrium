# Templates — Public-Page Baselines

> **Feature Area**: Templates — committed ARIA baselines of the public templates' home pages
> **Schema**: none — the baselines lock what each template's config already renders
> **E2E Specs**: `specs/templates/baselines.spec.ts`
> **Status**: `[~]` Authored — the tests skip by default; each criterion is green once the Linux regenerator has committed its baseline

---

## Overview

ARIA-only; the doctrine is written once, in [Foundations Baselines](../design-system/foundations-baselines.md). A template renders on the component types already pixel-locked, so what is the template's own is the structure its config composes.

Only the starter holds a baseline. The other templates are held by their own behavioural specs under `specs/templates/<slug>/`. A template here is booted as `sovrium init` scaffolds it, seeded on a fixed day when it ships a seed, and read with the browser clock pinned to that day, so nothing in a baseline depends on when it was taken.

---

## US-TEMPLATES-BASELINES: The templates' public pages are locked by structure

**As a** developer starting from a template,
**I want to** have the structure of each public template's home page committed as a baseline,
**so that** a change to the engine or to a template's config that reorders, drops or relabels what a visitor reaches is caught before a template ships.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                | Status |
| --------------------------------- | ------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-BASELINES-001        | The Hello World page matches its committed accessible-structure baseline | ✅     |
| APP-TEMPLATE-BASELINES-REGRESSION | Every public template page matches its structure baseline                | ✅     |

### Implementation References

- **Spec file**: [`specs/templates/baselines.spec.ts`](../../../../specs/templates/baselines.spec.ts)
- **Templates**: `src/templates/hello-world/app.yaml`, booted with the CLI the way `sovrium init` scaffolds it
