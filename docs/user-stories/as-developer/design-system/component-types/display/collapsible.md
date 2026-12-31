# Design System — `collapsible`

> **Feature Area**: Design System — the display primitive that hides one region behind one trigger
> **Schema**: `src/domain/models/app/pages/components/component-types/display/collapsible.ts`
> **E2E Spec**: `specs/design-system/component-types/display/collapsible.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Collapsible

---

## Overview

"Show advanced settings", "Read the full changelog", "Three more repositories": one region a reader opens when they want it, closed otherwise. Sovrium has `accordion`, which is a set of regions where opening one may close another, and authors reach for a one-item accordion to get a single disclosure — with an accordion's chrome and its exclusivity rule attached. `collapsible` is the single region: one trigger, one body, no siblings.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-COLLAPSIBLE: one region behind one trigger

**As a** schema author,
**I want to** hide a group of components behind a single labelled trigger that a reader opens and closes in place,
**so that** secondary content stays out of the way without the chrome and the exclusivity of an accordion.

### Zero script by default

With `hydrate` absent or `false`, the type renders the browser's own disclosure, `<details>` with a `<summary>` holding `triggerLabel`: it opens and closes with no script, on a page that ships none (`-001`). `defaultOpen: true` renders it open (`-002`). `hydrate: true` mounts shadcn's Collapsible on Base UI instead, for the animated height: the trigger is then a button reporting `aria-expanded` and naming the region it controls (`-003`). Both renderings are the same contract to a reader — a trigger that says whether its region is open.

### One region, so no siblings and no exclusivity

Two collapsibles side by side are two independent regions: opening the second never closes the first (`-004`). That is the line between this type and `accordion`, and the criterion that keeps an implementation from sharing the accordion's group state.

### The trigger has a name

`triggerLabel` is required (a `$t:` key is accepted): a disclosure with no words on its trigger is a chevron a reader has to guess about, so a collapsible without one is refused at validation (`-005`).

### Configuration

A fragment of a page's `components`:

```yaml
- type: collapsible
  triggerLabel: Show advanced settings
  children:
    - type: text
      element: p
      content: Webhook retries, request timeout and the signing secret.
- type: collapsible
  triggerLabel: Release notes for 0.38
  defaultOpen: true
  hydrate: true
  children:
    - type: text
      element: p
      content: Charts gain radar and radial layouts.
```

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                   | Status |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-001        | By default the region is a closed `<details>` whose `<summary>` reads `triggerLabel`, and activating the summary shows it   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-002        | `defaultOpen: true` renders the region open on load                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-003        | `hydrate: true` renders a trigger button that reports `aria-expanded` and names the region it controls, toggled on press    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-004        | Two collapsibles open independently: opening the second leaves the first open                                               | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-005        | A collapsible with no `triggerLabel` is refused at validation, and the message names `triggerLabel`                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-COLLAPSIBLE-REGRESSION | A reader opens the advanced settings and the release notes on one page, each on its own, with and without the hydrated form | ✅     |

### Implementation Notes

- **The key is `hydrate`**, following `dialog.hydrate`.
- **Joins `CONTAINER_TYPES`**: `children` fills the region.

### Implementation References

- **Related**: [`accordion`](../display.md) — the set of regions this type is not
