# Action Capability Gate

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/action-capability-gate.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` (`ActionColumnSchema.capability`)

---

## Overview

`visibility.capability` gates a **component**. The affordance a members directory has to withhold is one **column** of one grid — and a table column is not a component, so the column carries its own `capability` key.

---

## US-PAGES-ACCESS-ACTION-CAPABILITY-GATE: Action column capability gate

**As a** developer,
**I want to** reserve a grid's action column to a caller who may actually perform those actions,
**so that** the row gestures a backend would refuse are never painted, and their endpoints never reach the browser.

### Configuration

```yaml
columns:
  - field: email
    label: Email
  - type: actions
    label: Account actions
    capability: administer-accounts # absent for everyone else
    actions:
      - label: Ban
        action:
          type: fetch
          url: /api/auth/admin/ban-user
          method: POST
```

### Why not one of the two obvious alternatives

Neither gives the same result.

1. **Two grids, one gated and one not.** There is no negated caller capability, so an account administrator would satisfy the gate on the first grid and receive the second as well — two directories, one page.
2. **A server-computed per-row flag plus `visibleWhen`.** That is client-side row filtering: every action's URL is still serialised into `data-island-props`. `visibility.capability` exists to keep what a caller may not use out of the page, and a flag does not.

### Why the column and not the item

Gating the three items individually leaves a labelled `Actions` header over three empty cells. The column then announces a power the caller does not have, which is the greyed-out-button failure in another spelling. The column is the unit that can be honestly absent.

An item-level gate is a two-line addition the day a **mixed** column exists. None does, and a key with no call site is inert config.

### Why only an action column

Deliberately absent from `FieldColumnSchema`. A field column renders data the grid already fetched over the wire, so hiding the column hides nothing — security theatre with a security-sounding name. Field-level confidentiality is `tables[].fields[].permissions`, enforced at the API.

An action column is the opposite: its URLs, methods and bodies exist **only** in the config, so withholding the column genuinely withholds them.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                 | Status |
| ------------------------------- | ------------------------------------------------------------------------- | ------ |
| APP-PAGES-COLUMN-CAPABILITY-001 | An account administrator receives the action column                       | ✅     |
| APP-PAGES-COLUMN-CAPABILITY-002 | A console viewer keeps the grid and loses the action column               | ✅     |
| APP-PAGES-COLUMN-CAPABILITY-003 | The withheld column never reaches the island props                        | ✅     |
| APP-PAGES-COLUMN-CAPABILITY-004 | An ungated action column is untouched, for everyone                       | ✅     |
| APP-PAGES-COLUMN-CAPABILITY-005 | A FIELD column takes no capability, and an unknown one is refused at boot | ✅     |

### Implementation Notes

- **`-003` is the load-bearing assertion.** The grid is an island, so its columns reach the browser as serialised props. It asserts the ban endpoint IS in the document for a caller who may ban and is ABSENT for one who may not — which is what makes the absence a real absence rather than a page that failed to render.
- **`-002` carries a positive control.** `expect(getByText('Email')).toBeVisible()` proves the grid painted; without it, an empty page would satisfy the criterion.
- **A misplaced gate is refused, not ignored.** A `capability` on a field column is refused at boot by the excess-property reporter, naming the property, its position and what is accepted there.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` → `ActionColumnSchema.capability`
- **Capability set**: `src/domain/models/app/pages/components/visibility.ts` → `CALLER_CAPABILITIES`
- **Evaluator**: `src/presentation/render/resolve/visibility-filter.ts` (the component-level sibling)
- **E2E Spec**: `specs/pages/access/action-capability-gate.spec.ts`

### Regression Test

| Spec ID                                  | Workflow                                                                                                                 | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `APP-PAGES-COLUMN-CAPABILITY-REGRESSION` | A gated directory withholds its action column and its endpoints from a console viewer, and refuses an unknown capability | `[ ]`  |

---

## Coverage Summary

| User Story                             | Title                         | Spec Count | Status   |
| -------------------------------------- | ----------------------------- | ---------- | -------- |
| US-PAGES-ACCESS-ACTION-CAPABILITY-GATE | Action column capability gate | 5          | Complete |
| **Total**                              |                               | **5**      |          |
