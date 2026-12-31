# Post-Login Landing

> **Feature Area**: Authentication — Per-role landing resolution after login
> **Schema**: `src/domain/models/app/auth/index.ts` (`landingPath`, `noAccessPath`) + `src/domain/models/app/auth/roles/index.ts` (`defaultLanding`, `pickerLanding`)
> **E2E Specs**: `specs/authentication/post-login-landing.spec.ts`

---

## Overview

After authentication, customers and admins should land on the right page automatically. **Sovrium expresses this as auth configuration**, not as a per-page primitive: each role declares a `defaultLanding` URL, the auth schema declares a `landingPath` (the engine-resolver mount point), and a `noAccessPath` fallback handles the "no role matched" case.

The picker for multi-record customers is just a normal page — the role declares its `pickerLanding` URL, and the engine redirects there when the templated `defaultLanding` evaluates to more than one assignment. There is no engine convention on the picker URL: designers pick `/portal/select/clients`, `/select-company`, `/companies-picker`, or anything else.

Memberstack's "Custom Redirects" primitive validates the direction (configurable post-login URL); Sovrium adds role and assignment-count dimensionality.

---

## US-AUTH-POST-LOGIN-LANDING: Post-Login Landing

**As a** developer,
**I want to** declare per-role landing rules that resolve at session-establish time,
**so that** customers land on their record (or a picker), admins land on the admin home, and unmatched users hit a configurable fallback — all without per-page redirect logic.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  scopeTables: [clients, projects]
  defaultRole: customer-admin
  landingPath: /portal
  noAccessPath: /403
  roles:
    - name: engineer
      defaultLanding: /admin
    - name: customer-admin
      defaultLanding: /portal/clients/$currentUser.assignments.clients[0]
      pickerLanding: /portal/select/clients

pages:
  - name: portal-landing
    path: /portal
    access:
      require: authenticated
      redirectTo: /login
    components: []

  - name: client-detail
    path: /portal/clients/:id
    access: authenticated
    components: []

  - name: client-picker
    path: /portal/select/clients
    access: authenticated
    components:
      - type: list
        props:
          id: clients
        dataSource:
          table: clients
          filter:
            - field: id
              operator: in
              value: $currentUser.assignments.clients
        children:
          - type: text
            content: $record.name

  - name: admin-home
    path: /admin
    access: [engineer]
    components: []

  - name: forbidden
    path: /403
    access: authenticated
    components: []
```

### Resolution Logic

When a session navigates to `auth.landingPath`, the engine walks `auth.roles[]` in declaration order and applies the first role the user holds. For each candidate role:

| `defaultLanding` shape            | Assignment count for templated `<table>` | Engine action                 |
| --------------------------------- | ---------------------------------------- | ----------------------------- |
| Bare URL (no template)            | n/a                                      | Redirect to `defaultLanding`  |
| Templated (`...assignments.X[0]`) | 1                                        | Substitute `[0]` and redirect |
| Templated                         | >1 AND `pickerLanding` set               | Redirect to `pickerLanding`   |
| Templated                         | >1 AND no `pickerLanding`                | Continue to next role         |
| Templated                         | 0                                        | Continue to next role         |

If no role matches, redirect to `auth.noAccessPath` (default `/403`). Unauthenticated users are caught earlier by the existing `access: { require: 'authenticated', redirectTo: ... }` guard on the landing page itself — the resolver only runs for authenticated sessions.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                     | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-LANDING-001          | Better Auth global admin (engineer role) redirects to role's bare-URL `defaultLanding` (e.g., `/admin`)                                                                       | ✅     |
| APP-AUTH-LANDING-002          | Single `user_access` row → engine substitutes `$currentUser.assignments.<table>[0]` in templated `defaultLanding`                                                             | ✅     |
| APP-AUTH-LANDING-003          | Multi-record same scope → engine redirects to role's `pickerLanding` (URL is fully user-controlled, no engine convention)                                                     | ✅     |
| APP-AUTH-LANDING-004          | Assignments across multiple roles follow role declaration order in `auth.roles[]`                                                                                             | ✅     |
| APP-AUTH-LANDING-005          | Unauthenticated visitor → existing `access.redirectTo` guard fires before the resolver, redirects to `/login?redirect=/portal`                                                | ✅     |
| APP-AUTH-LANDING-006          | Authenticated user with no matching role (zero assignments AND not a global admin) → redirects to `auth.noAccessPath` (default 403)                                           | ✅     |
| APP-AUTH-LANDING-REGRESSION   | User can complete full post-login landing workflow across all redirect arms                                                                                                   | ✅     |
| APP-AUTH-LANDING-007          | A built-in role (`admin`, `member`, `viewer`) listed in `auth.roles` with only a `defaultLanding` sends its members there from the landing path, with no custom role declared | ✅     |
| APP-AUTH-LANDING-REGRESSION-2 | Finance and a member each land on their own page after signing in                                                                                                             | [ ]    |
| APP-AUTH-LANDING-008          | A built-in `member` listed only for its landing stays a member: the operator console and the admin API answer 404, and row rules still apply to it                            | ✅     |
| APP-AUTH-LANDING-009          | A custom role with a bare-URL `defaultLanding` sends the accounts holding it there; an account holding none of the listed roles still goes to `noAccessPath`                  | ✅     |
| APP-AUTH-LANDING-REGRESSION-3 | Coworkers and editors each land on their own page after signing in                                                                                                            | ✅     |

### A landing for a built-in role (`-007`)

An expenses app wants finance to land on the review queue and members on their own expenses. A built-in role may be listed with nothing but `defaultLanding` (and `pickerLanding`); its level, tier and invite right stay the engine's, and declaring one of them beside a built-in name is refused (DEC-199). At `auth.landingPath` a session holding that role lands there, in declaration order with the custom roles. Pointer: the landing resolver behind `page-access-check.ts` (`src/domain/models/app/pages/`) matches a built-in role by name.

### A landing never promotes (`-008`)

Listing a built-in role changes where it lands and nothing else.

### A bare URL lands the role's holders (`-009`)

A bare URL lands the accounts that hold that role (and global admins, as `-001` pins): a coworker space declaring `editor → /editor` and `coworker → /varendouce` sends each to its own page. An account holding none of the listed roles reaches `noAccessPath`, so a bare URL is never a catch-all.

### Schema Cross-Validation

The schema enforces these invariants at config-load time:

1. **`pickerLanding` requires `defaultLanding`** — pickerLanding is the multi-record fallback; without a templated defaultLanding it is unreachable. Rejected per-role via `Schema.filter`.
2. **`pickerLanding` requires templated `defaultLanding`** — if `defaultLanding` is a bare URL, `pickerLanding` is unreachable.
3. **`defaultLanding` accepts at most one `$currentUser.assignments.<table>[0]` token** — multiple tokens make the count-which-table inference ambiguous.
4. **`pickerLanding` accepts no assignment tokens** — the multi-record case has no single ID to substitute.
5. **`auth.landingPath` is required when any role has `defaultLanding` or `pickerLanding`** — without a mount point the resolver has nowhere to fire.
6. **`auth.landingPath` MUST be backed by a page declaration with the same `path`** — the page acts as the access guard for the unauthenticated case. The page itself can be empty (`components: []`); its `access` block (e.g. `access: { require: 'authenticated', redirectTo: '/login' }`) is what bounces anonymous visitors before the landing resolver runs. Without a co-located page, `/portal` would 404 for anonymous visitors instead of redirecting to login. Authenticated visitors hit the resolver and are redirected away before the (empty) page renders, so the page never appears in the UI.

### Competitive Precedent

- **Memberstack** ships a "Custom Redirects" primitive — global URLs for login/signup/logout. Sovrium extends this with role and assignment-count dimensionality.
- **Noloco / Stacker / Softr / Airtable Interfaces / Glide / Retool Embedded** — none expose post-login redirect as schema; landing is hardcoded in app code or assumed to be a single dashboard URL.

### Implementation References

- **Schema**: `src/domain/models/app/auth/index.ts` → `AuthSchema.landingPath`, `AuthSchema.noAccessPath`
- **Schema**: `src/domain/models/app/auth/roles/index.ts` → `RoleDefinitionSchema.defaultLanding`, `RoleDefinitionSchema.pickerLanding`
- **Junction**: `user_access` rows queried at request time via `$currentUser.assignments.<table>` resolver
- **Active scope**: when `pickerLanding` resolves, the active-scope session API ([active-scope-session.md](active-scope-session.md)) takes over for in-app switching
- **Sidebar**: scoped sidebar ([../pages/access/scoped-sidebar.md](../pages/access/scoped-sidebar.md)) reflects the resolved assignment via `$currentUser.activeAssignment`
