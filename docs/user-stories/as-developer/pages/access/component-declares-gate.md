# Component Declares Gate

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/component-declares-gate.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`VisibilitySchema.declares`, `VisibilitySchema.unlessDeclares`)

---

## Overview

`page.requires` is all-or-nothing: an unmet page is not registered and 404s. That is right for a page that would be **meaningless** — an API-keys console on an instance with no `auth.apiKeys`. It is wrong for a page that must still be reachable and say something honest: an Automations directory on an app declaring none is not a 404, it is a page with an empty state.

`page.requires`' own docstring already names this escape hatch — _"a page needing either of two capabilities is two pages, or one page whose components carry their own `visibility`"_. These two keys are it.

---

## US-PAGES-ACCESS-COMPONENT-DECLARES-GATE: Component declares gate

**As a** developer,
**I want to** alternate a page's body on what the app being served declares,
**so that** one authored page serves every operator instead of one builder per configuration.

### Configuration

```yaml
components:
  # The catalogue, only on an app that declares automations
  - type: table
    visibility:
      declares: automations
  # The honest empty state, only on an app that declares none
  - type: empty
    visibility:
      unlessDeclares: automations
```

### The other subject

`visibility.capability` asks what the **caller** may do. `declares` asks what the app being **served** declares — the same question `page.requires` asks, one level down. `PageCapabilitySchema` is reused verbatim rather than copied, so the two levels can never drift into disagreeing about what "declares automations" means.

In a standalone app this is close to a comment: the author already knows what they declared. In an **embedded** app — a console mounted into an operator's app — the host's config is a fact the embedded config cannot otherwise reach, and alternating a body on it is the only way one authored page serves every operator.

### Why `unlessDeclares` is a sibling key, and why there is no `unlessCapability`

A union at `declares`' value position would re-shape a node the docs property walker addresses by the identifier on its outermost node — the re-keying hazard `page-binding-validation.ts` records for every rule it holds, and the same reason `capability` sits beside `condition` rather than inside it. A flat sibling changes no existing node.

There is deliberately **no** `unlessCapability`. An alternating body needs both halves in one page; a caller who lacks a power is shown **nothing**, not something else — and the affordance that motivated a negation (an action column withheld from a non-administrator) is gated on the column instead. A negation with no call site is inert config.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                  | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DECLARES-GATE-001 | An app that declares the capability gets the declared body                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DECLARES-GATE-002 | The same page on an app declaring none swaps to the empty state                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DECLARES-GATE-003 | The unmet half is EXCLUDED from the HTML, not hidden                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DECLARES-GATE-004 | An unknown capability is refused at boot rather than never being met                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DECLARES-GATE-005 | Requiring a capability declared AND not declared is refused at boot                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DECLARES-GATE-006 | The two halves may name DIFFERENT capabilities                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DECLARES-GATE-007 | A capability turned OFF reads as NOT declared                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DECLARES-GATE-008 | The same page on a host that enables it gets the declared half                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DECLARES-GATE-009 | Scope tables asked of a component bound to no table hold when the app lists one                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DECLARES-GATE-010 | Scope tables asked of a grid, or of a sheet's footer button, hold only for the table it is bound to when the app scopes that table                                                                                                                                                         | ✅     |
| APP-PAGES-DECLARES-GATE-011 | `analytics.full` holds only where the app declares analytics with `profile: full`: a page requiring it is served there and answers 404 under `audience-only`, under the default profile and with no `analytics` block, and a body alternates on it through `declares` and `unlessDeclares` | ✅     |

#### Scope tables: the one capability asked of a table

`auth.scopeTables` is a fact about one table as much as about the app : one record sheet can serve every table, and "Who has access" belongs only on the tables a grant can name. Asked where nothing is bound to a table it holds when the app lists at least one scope table (-009). Asked of a component bound to a table — its own `dataSource.table`, after `$param.table` has resolved — or of a record sheet's footer button, which takes `declares` at its own root and is asked about the sheet's table, it holds only when that table is listed (-010). Every other capability answers the same whatever table is named.

#### `false` is a declaration of absence

`PageCapabilitySchema` is reused verbatim from `page.requires`, so both levels ask one predicate and can never drift on what "declares automations" means.

`analytics` is named by a key whose schema is `Boolean | Struct`, and `api-routes.ts` leaves every `/api/analytics/*` endpoint unregistered for `analytics: false`. The predicate therefore reads `false` as not declared, as it does for `auth.apiKeys` and `auth.twoFactor`: the `declares` half and its panels are left out, and the honest empty state of the `unlessDeclares` half is drawn. `-007` and `-008` pin it.

### Implementation Notes

- **`-001` and `-002` are a pair and neither is meaningful alone.** They serve the SAME page definition to two differently-configured apps. Read together, they prove that the app's config decides, and not the page.
- **`-003` is the security-shaped one.** A body that alternates is not a style: shipping both halves and hiding one tells a reader-of-source that the instance has a capability it does not have.
- **`-006` pins the false-refusal boundary** the decode rule was written around. `declares: automations` beside `unlessDeclares: agents` is "for apps that automate but have no agents", and must keep booting.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/visibility.ts` → `declares`, `unlessDeclares`
- **Capability set + predicates**: `src/domain/models/app/pages/requires.ts`, `src/domain/models/app/pages/page-requires.ts`
- **Decode rule**: `src/domain/models/app/pages/page-binding-validation.ts` → family 10
- **Sheet footer button**: `src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts` → `RecordDrawerActionSchema.declares`
- **E2E Spec**: `specs/pages/access/component-declares-gate.spec.ts`

### Regression Test

| Spec ID                              | Workflow                                                                                           | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-DECLARES-GATE-REGRESSION` | One page serves an automating app and a bare one with opposite bodies, and refuses a contradiction | `[x]`  |

---

## Coverage Summary

| User Story                              | Title                   | Spec Count | Status   |
| --------------------------------------- | ----------------------- | ---------- | -------- |
| US-PAGES-ACCESS-COMPONENT-DECLARES-GATE | Component declares gate | 11         | Complete |
| **Total**                               |                         | **11**     |          |
