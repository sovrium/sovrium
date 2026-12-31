# Console Surface Capability Gating

> **Feature Area**: Admin Dashboard - Mount
> **Schema**: `src/domain/models/app/pages/requires.ts`
> **E2E Specs**: `specs/admin/dashboard/page-requires.spec.ts`

---

## Overview

The console ships surfaces whose usefulness depends on the OPERATOR's configuration, not its own. `/api-keys` is the example: it exists only where the operator declared `auth.apiKeys`, and an instance without them has no keys to list, mint or revoke. The page declares `requires: [auth.apiKeys]`, the platform primitive described in [US-PAGES-CREATING-PAGES-REQUIRES](../../../as-developer/pages/creating-pages.md). This story owns what the console does with it.

---

## US-ADMIN-DASHBOARD-PAGE-REQUIRES: Console Surface Capability Gating

**As a** Sovrium operator,
**I want to** see only the console surfaces my own configuration supports,
**so that** I never reach an operational page with nothing on it and no way to tell whether that is a bug.

### Configuration

The operator declares the capability; the console page declares the requirement.

```yaml
# The operator's app
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true
```

```yaml
# The console page, inside the embedded preset
pages:
  - name: api-keys
    path: /api-keys
    requires: [auth.apiKeys]
```

With `apiKeys` declared, `/_admin/api-keys` serves. Without it, the path 404s **for a signed-in admin** — the surface is not registered at all, exactly as if the console had never shipped it.

### Acceptance Criteria

| Spec ID                           | Criterion                                                            | Status |
| --------------------------------- | -------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-PAGE-REQUIRES-001 | A console surface whose operator capability is declared is reachable | ✅     |
| ADMIN-DASHBOARD-PAGE-REQUIRES-002 | The same surface is absent when the operator declares nothing        | ✅     |

### Implementation Notes

- **The absence is asserted against a SIGNED-IN ADMIN, never an anonymous caller.** Anonymous is 404 on every console surface under the anti-enumeration rule (S1), so an anonymous assertion would pass whether or not the gate exists — it would prove nothing. Each 404 is also paired with a 200 on the console root of the SAME server, so it is the gate rather than a dead mount.
- **The two sign-ins in the regression use different addresses.** Its two boots share one database, so reusing the first admin's email would fail at sign-up rather than at the gate the step is about.
- **The evaluation target is the OPERATOR's app.** A mounted preset page's requirement is answered from `config.app`, not from the preset's own config — that inversion is the entire reason the primitive exists.

### Implementation References

- **The gate this replaced**: a hand-written `if` in the retired console surface builder; the page now declares `requires: ['auth.apiKeys']` (`src/admin/config/pages/api-keys.ts`)
- **Predicates**: `src/domain/models/app/pages/page-requires.ts`
- **Mount**: `src/presentation/api/admin/mounted-app-routes.ts`
- **E2E Spec**: `specs/admin/dashboard/page-requires.spec.ts`

---

## Regression Tests

| Spec ID                                    | Workflow                                                                          | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------- | ------ |
| `ADMIN-DASHBOARD-PAGE-REQUIRES-REGRESSION` | The console shows a capability-backed surface only where the operator declared it | `[x]`  |

---

## Coverage Summary

| User Story                       | Title                             | Spec Count           | Status   |
| -------------------------------- | --------------------------------- | -------------------- | -------- |
| US-ADMIN-DASHBOARD-PAGE-REQUIRES | Console Surface Capability Gating | 2                    | Complete |
| **Total**                        |                                   | **2 + 1 regression** |          |
