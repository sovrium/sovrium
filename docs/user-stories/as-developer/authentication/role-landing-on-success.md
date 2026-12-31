# Role-Landing Login onSuccess

> **Feature Area**: Authentication — Per-role landing from a single login form
> **Schema**: `src/domain/models/app/pages/components/action.ts` (`ActionResponseTypeSchema` adds `role-landing`)
> **E2E Specs**: `specs/authentication/role-landing-on-success.spec.ts`
> **Builds on**: [Post-Login Landing](./post-login-landing.md) (`auth.landingPath` resolver)

---

## Overview

A login form's `onSuccess` otherwise carries a single hardcoded `navigate` path — every authenticated user lands on the same page regardless of their role. That ignores the per-role `auth.roles[].defaultLanding` rules that the [Post-Login Landing](./post-login-landing.md) feature already resolves server-side.

This feature adds an opt-in `onSuccess` mode, `type: role-landing`, for `type: auth`, `method: login` actions. Instead of a fixed destination, the form navigates to the app's configured `auth.landingPath`, where the **existing** per-role landing resolver (`render-page.tsx` → `resolveLandingPath`) redirects each authenticated user to their own role's `defaultLanding`. The SAME login form therefore lands different roles on different pages — a global admin on the bare `defaultLanding`, a single-assignment scoped user on the templated `defaultLanding`, a multi-assignment user on the `pickerLanding`, and an unmatched user on `noAccessPath`.

No new endpoint is introduced: `role-landing` is a thin client behavior ("after login, go to `auth.landingPath`") that reuses the server-side landing resolver.

---

## US-AUTH-ROLE-LANDING-ON-SUCCESS: Role-Landing Login onSuccess

**As a** developer,
**I want to** declare `onSuccess: { type: role-landing }` on a single login form,
**so that** every role lands on its own `auth.roles[].defaultLanding` after login without me hardcoding a per-role redirect path or maintaining one login form per role.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  landingPath: /portal # resolver mount (also a co-located guard page)
  noAccessPath: /403
  roles:
    - name: engineer
      defaultLanding: /engineer-home # bare URL — matches global admins
    - name: customer-admin
      defaultLanding: /portal/clients/$currentUser.assignments.clients[0]
      pickerLanding: /portal/select/clients

pages:
  - name: login
    path: /login
    access: all
    components:
      - type: form
        props: { id: login-form }
        action:
          type: auth
          method: login
          strategy: email
          onSuccess:
            type: role-landing # ← navigate to auth.landingPath, resolver does the rest
```

### Behavior

On a successful login, when `onSuccess.type` is `role-landing`, the client navigates to `auth.landingPath` (e.g. `/portal`). The existing landing resolver then redirects the session to the matching `auth.roles[].defaultLanding`:

- **Global admin** (Better Auth `isUnrestricted`) → first role with a bare `defaultLanding` (e.g. `/engineer-home`).
- **Single-assignment scoped user** → templated `defaultLanding` with `$currentUser.assignments.<table>[0]` substituted (e.g. `/portal/clients/c1`).
- **Multi-assignment user** → role's `pickerLanding`.
- **No matching role** → `auth.noAccessPath` (default `/403`).

`role-landing` requires `auth.landingPath` (and per-role `defaultLanding`) to be configured. It is only meaningful on a `type: auth`, `method: login` action. The existing `navigate`, `reset`, `message`, and `successPage` `onSuccess` modes are unchanged (additive literal).

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                               | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-ROLE-LANDING-001        | Login via `onSuccess.type=role-landing` as a Better Auth global admin redirects to the first role's bare `defaultLanding`               | ✅     |
| APP-AUTH-ROLE-LANDING-002        | Login via `onSuccess.type=role-landing` as a single-assignment scoped user redirects to the templated `defaultLanding` (id substituted) | ✅     |
| APP-AUTH-ROLE-LANDING-REGRESSION | One `role-landing` login form lands two different roles on their own `defaultLanding` across a single workflow                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/action.ts` → `ActionResponseTypeSchema` adds the `role-landing` literal; documented on `ActionResponseSchema`.
- **Client**: `src/presentation/render/elements/auth-form-renderer.tsx` (`resolveOnSuccessRedirect`), when `onSuccess.type === 'role-landing'`, sets the form's post-login redirect target to `app.auth.landingPath`; `src/presentation/islands/auth-form/auth-form-submit.ts` navigates to the same-origin `redirectUrl`.
- **Server**: `src/presentation/render/page/page-access-gating.tsx` → `resolveLandingRedirect` / `src/domain/models/app/pages/landing-resolver.ts` → `resolveLandingPath` perform the per-role redirect at `auth.landingPath`.
