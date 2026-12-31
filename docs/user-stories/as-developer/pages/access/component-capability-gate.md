# Component Capability Gate

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/component-capability-gate.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`CALLER_CAPABILITIES`, `VisibilitySchema.capability`)

---

## Overview

`page.requires` asks what the app being **served** declares. `visibility.capability` asks what the person **asking** may do: an action column or an Invite affordance can be painted only for an account administrator.

It reads a **closed set** of powers the requesting session must hold.

---

## US-PAGES-ACCESS-COMPONENT-CAPABILITY-GATE: Component capability gate

**As a** developer,
**I want to** gate a component on what the caller may DO rather than on the name of their role,
**so that** an affordance the backend would refuse is never painted in the first place.

### Configuration

```yaml
pages:
  - name: members
    path: /members
    components:
      # Anyone who may reach the operator console at all
      - type: text
        content: Operator console
        visibility:
          capability: admin-console
      # Only a caller who may create, ban and re-role users
      - type: button
        content: Invite a member
        visibility:
          capability: administer-accounts
```

| Capability            | Predicate                                                                  |
| --------------------- | -------------------------------------------------------------------------- |
| `admin-console`       | `isAdminTier(session.role, app)` — may reach the operator console at all   |
| `administer-accounts` | `isAdminEquivalent(session.role, app)` — may create, ban and re-role users |

The two are genuinely different, which is why both exist: an `admin-viewer` satisfies the first, reaches the console, and is 404ed by the admin-route middleware on every account **write**. A surface painting Change-role for them would be painting a control the backend refuses.

### Why not `visibility.roles`

Two points, and the second decides.

1. **Exclusion is the same for every gate.** `when`, `roles` and `capability` all leave excluded content out of the page (US-PAGES-AUTH-COMPONENTS, `APP-PAGES-AUTH-024` … `-028`), so exclusion does not tell the gates apart; the reason below does.
2. **A role NAME is not a power.** Whether `operator` may re-role someone is a computation over the whole auth config — the level it declares, whether a higher one exists, whether the built-ins were renamed. On an app that declares its own roles, a list of built-in names may share **no** member with the roles that actually hold the power.

### Why it sits beside `condition` rather than inside it

`visibility.condition` is a `{ field, operator, value }` **struct**, not a union. Admitting a capability there would re-shape a node the docs property walker addresses by the identifier on its outermost node — the exact re-keying hazard `page-binding-validation.ts` records — and would need a fake `field: $caller.capability` string, reintroducing the open-string typo class the closed set exists to prevent. As a sibling it composes with `when` and `roles` by AND, exactly as those two already compose with each other.

### Exclusion, not disabling

An unmet capability removes the component from the SSR output **entirely**, as `condition`, `when` and `roles` do. It is also why an unmet capability renders NOTHING rather than a disabled control: a greyed-out Change-role button advertises a power the backend will answer with 404 (standing rule S1). Anonymous callers hold no capability, so a gated component is absent for them without any `when: authenticated` beside it.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                      | Status |
| ----------------------------- | ------------------------------------------------------------------------------ | ------ |
| APP-PAGES-CAPABILITY-GATE-001 | An account administrator receives the gated components                         | ✅     |
| APP-PAGES-CAPABILITY-GATE-002 | A console viewer keeps the frame and loses the account-write affordances       | ✅     |
| APP-PAGES-CAPABILITY-GATE-003 | An ordinary member receives neither, and an anonymous visitor receives neither | ✅     |
| APP-PAGES-CAPABILITY-GATE-004 | An unmet capability EXCLUDES from the HTML rather than hiding or disabling     | ✅     |
| APP-PAGES-CAPABILITY-GATE-005 | The gate composes with `when` and `roles` by AND                               | ✅     |
| APP-PAGES-CAPABILITY-GATE-006 | An unknown capability is refused at boot rather than never being met           | ✅     |

### Implementation Notes

- **`-001` is a positive control.** It keeps an over-eager gate from hiding the components from their rightful audience. `-002`, `-003` and `-004` are the discriminating ones.
- **Entry criterion for a third capability**: decidable from the (session, app) pair by ONE pure predicate with no I/O — the same criterion `PAGE_CAPABILITIES` states. A power needing a database read ("may edit THIS record") would make a component appear and disappear between two renders of the same page, which is worse than one that is honestly absent. Row-level scoping is deliberately out of reach for exactly that reason: page render has no seam for the round-trip it would need.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/visibility.ts` → `CALLER_CAPABILITIES`, `CallerCapabilitySchema`, `VisibilitySchema.capability`
- **Predicates**: `src/domain/models/app/auth/roles/index.ts` → `isAdminTier`, `isAdminEquivalent`
- **Evaluator**: `src/presentation/render/resolve/visibility-filter.ts`
- **E2E Spec**: `specs/pages/access/component-capability-gate.spec.ts`

### Regression Test

| Spec ID                                | Workflow                                                                                                                              | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-CAPABILITY-GATE-REGRESSION` | A gated directory separates console access from account administration, excludes rather than hides, and refuses an unknown capability | `[ ]`  |

---

## Coverage Summary

| User Story                                | Title                     | Spec Count | Status   |
| ----------------------------------------- | ------------------------- | ---------- | -------- |
| US-PAGES-ACCESS-COMPONENT-CAPABILITY-GATE | Component capability gate | 6          | Complete |
| **Total**                                 |                           | **6**      |          |
