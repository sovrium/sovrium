# Admin-Plane Role Guard Agreement

> **Feature Area**: Authentication — Admin plane authorization
> **Implementation**: `src/presentation/api/auth/better-auth-routes.ts` (`applyAdminRoleCheckMiddleware`), `src/presentation/api/auth/admin-invitation-routes.ts` (`requireAdminCaller`)
> **Schema**: `src/domain/models/app/auth/roles/index.ts` (`isAdminEquivalent`, `resolveAdminRole`, `assignableRoleNames`), `src/domain/models/app/auth/permission-evaluation.ts` (`isAdminRole`)
> **API Routes**: every `POST|GET /api/auth/admin/*` (Better Auth admin plane + the Sovrium-owned invitation handlers); every non-GET `/api/admin/*` route (the operational writes, DEC-293)
> **E2E Specs**: `specs/authentication/admin-plane-role-guard.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

Sovrium answers "is this caller an operator?" the same way on every plane, from
the roles the app declares:

| Plane                                             | Guard                                                     | Predicate                             |
| ------------------------------------------------- | --------------------------------------------------------- | ------------------------------------- |
| The `/_admin` console + Sovrium's `/api/admin/*`  | `requireAdminTier` → `resolveDashboardTier`               | admin-**tier** (config-aware)         |
| The Better Auth admin plane (`/api/auth/admin/*`) | `applyAdminRoleCheckMiddleware` → **`isAdminEquivalent`** | admin-**equivalent** (config-aware)   |
| `invite-user` / `accept-invitation`               | `requireAdminCaller` → **`isAdminEquivalent`**            | admin-**equivalent**, denying **404** |

An app whose top role is named anything other than `admin` (say `engineer`, 80,
above `customer-admin`, 40, and `customer-member`, 20) reaches the whole admin
plane with that role, and a role that is not equivalent is answered **404** out of
it, never 403. `resolveAdminRole` reads the highest-`level` role from the
committed config; `AUTH_ADMIN_ROLE` only seeds the role the **bootstrap** admin is
given.

---

## US-AUTH-ADMIN-PLANE-ROLE-GUARD: the console guard and the admin-plane guard agree on what "admin" means

**As a** developer whose app names its top operator role something other than
`admin`,
**I want to** have the admin plane admit exactly the roles that are
admin-equivalent for my app,
**so that** an operator who can see a control can actually invoke it — and so
that no surface renders an affordance its own backend will refuse.

### Behavior

- **Agreement on `isAdminEquivalent`, not widening.** Both
  `applyAdminRoleCheckMiddleware` and `requireAdminCaller` admit a caller **iff**
  `isAdminEquivalent(role, app)` — the app's resolved top role ∪ the built-in
  `admin` while its level 80 still dominates.
- **A non-admin-equivalent role is unchanged**: `member`, `viewer`, an
  admin-**tier** role such as `admin-viewer`, an undeclared role and an anonymous
  caller all still receive **404** (S1 anti-enumeration, never 403).
- **The console read surface is untouched.** An admin-tier caller who is not
  admin-equivalent keeps `GET /api/admin/users` and the `/_admin` directory —
  that is what a read-only operational data console is for (ADR-022).
- **No affordance without capability.** A row action, form or button whose target
  endpoint would refuse the current operator is **not rendered**.
- **The role picker offers exactly `assignableRoleNames(app)`** — the set the
  set-role write boundary already accepts.

### Resolution (DEC-081) — and why the alternatives were rejected

**Chosen: `isAdminEquivalent(role, app)`.**

1. **`isAdminTier` — rejected.** It admits `admin-viewer`, `operator` and
   `admin-editor` (`ADMIN_TIER_ROLE_NAMES`). This plane is not a read surface: it
   carries `set-role`, `ban-user`, `impersonate-user`, `create-user`, and a role
   named `admin-viewer` does not ban accounts or change roles.
2. **Narrowing the console to strict `admin` — rejected**: it hides the
   console from the operator an app with its own top role deliberately designated.
3. **`isAdminEquivalent`** is the predicate `adminRoleNamesFor` lists, so the
   last-admin lockout guard counts exactly the people the plane admits.

### Both guards answer 404

`applyAdminRoleCheckMiddleware` and `requireAdminCaller`
(`admin-invitation-routes.ts`) read the same predicate and refuse with the same
**404**, so neither tells a caller that the endpoint exists.

### Second contract — the read-only tier on operational writes (DEC-293)

`DashboardTierSchema` (`src/domain/models/app/auth/roles/role.ts`) documents
`admin-viewer` as "read-only dashboard (read routes only; write routes 404)".
The writes under `/api/admin/*` hold to it, but for the one the inventory keeps: `requireAdminTier`
(`src/presentation/api/middleware/auth.ts`) admits the tier to the reads, and an
editor guard refuses it the operational writes. None of those writes edits
configuration, so ADR-022 holds; every one changes what the running app does.

**Inventory of every non-GET `/api/admin/*` route**:

| Method + path                                       | Registered in                               | Class                                                             | `admin-viewer` / `operator` after this contract                       |
| --------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------- |
| `POST /api/admin/automations/runs/:runId/retry`     | `admin/automations-routes.ts`               | operational write (re-fires a run)                                | **404**, as anonymous (`-008`)                                        |
| `POST /api/admin/automations/:name/pause`           | `admin/automations-routes.ts`               | operational write                                                 | **404** (`-009`, `-014`)                                              |
| `POST /api/admin/automations/:name/resume`          | `admin/automations-routes.ts`               | operational write                                                 | **404** (`-009`)                                                      |
| `POST /api/admin/links`                             | `admin/links-routes.ts`                     | operational write (mints a public redirect)                       | **404** (`-010`)                                                      |
| `PATCH /api/admin/links/:slug`                      | `admin/links-routes.ts`                     | operational write (re-points a public redirect)                   | **404** (`-010`)                                                      |
| `DELETE /api/admin/links/:slug`                     | `admin/links-routes.ts`                     | operational write                                                 | **404** (`-010`)                                                      |
| `POST /api/admin/links/:slug/disable` · `/enable`   | `admin/links-routes.ts`                     | operational write                                                 | **404** (`-010`)                                                      |
| `POST /api/admin/connections/:id/authorize`         | `admin/connection-action-routes.ts`         | operational write (stores OAuth state bound to the caller)        | **404** (`-011`)                                                      |
| `POST /api/admin/connections/:id/disconnect`        | `admin/connection-action-routes.ts`         | operational write (deletes the shared and per-user tokens)        | **404** (`-011`)                                                      |
| `GET /api/admin/connections/:name/callback`         | `admin/connection-action-routes.ts`         | operational write on a GET (persists the exchanged token)         | needs a state only `authorize` mints — see Implementation Notes       |
| `POST /api/admin/design-system/shares`              | `admin/design-system-share-routes.ts`       | operational write (publishes the design system to a link holder)  | **404** (`-012`)                                                      |
| `DELETE /api/admin/design-system/shares/:id`        | `admin/design-system-share-routes.ts`       | operational write                                                 | **404** (`-012`)                                                      |
| `DELETE /api/admin/storage/transform-cache`         | `admin/overview-routes.ts`                  | operational write (drops every cached image variant)              | **404**, as a signed-in non-operator (`-017`)                         |
| `POST /api/admin/buckets/:bucketName/files`         | `admin/buckets-routes.ts`                   | operational write, **documented for the viewer tier — kept**      | **201**, unchanged (`-013`); refuses what the bucket refuses (`-018`) |
| `POST /api/admin/forms/:formName/submissions/_bulk` | `admin/forms-routes.ts`                     | read (a bulk lookup by ids, audited as "queried"; writes nothing) | unchanged                                                             |
| `POST /api/admin/invitations/:id/resend`            | `auth/admin-invitation-lifecycle-routes.ts` | operational write, already admin-equivalent only                  | already 404; gains a per-address budget (`-016`)                      |
| `DELETE /api/admin/invitations/:id`                 | `auth/admin-invitation-lifecycle-routes.ts` | operational write, already admin-equivalent only                  | already 404                                                           |
| `POST /api/admin/bootstrap/claim`                   | `server/bootstrap-routes.ts`                | first-run claim, token-gated before any role exists               | out of scope                                                          |
| any configuration mutation                          | —                                           | **none exists** — ADR-022 holds                                   | —                                                                     |

`src/presentation/api/admin/` also registers `/api/session/active-scope/*` and
`/api/internal/*`; neither is under `/api/admin/*` and neither is in scope.

**The contract.** `admin-viewer`, a role mapped to it with `dashboardTier`, and
the legacy `operator` alias receive **404 on every operational write above,
byte-identical to the anonymous answer** — the S1 shape, so a read-only
operator learns no more about a write route than a stranger. Every read stays 200. The bucket upload stays open to the viewer tier, as documented.
`admin-editor` — the built-in `admin`, a role named `admin-editor`, a role
mapped to it, and the app's top custom role — keeps every write. Resending one
invitation is budgeted per client address, consistent with the invite-user
budget: an admin session (or a stolen one) cannot turn the resend into an
unmetered mail cannon aimed at one inbox.

**Two storage writes (DEC-307).** Clearing the transform cache is on the
editor-only list (`-017`). A stranger is answered `401` on this route, so the
refusal the read-only tier must not be told apart from is the `404` a signed-in
member who is no operator gets. The console upload stays open to the read-only
tier and holds the bucket's own rules: a file larger than the bucket
`maxFileSize`, or of a type outside its `allowedMimeTypes`, is answered `413` or
`400` as the public upload answers it (`-018`).

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                               | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-PLANE-GUARD-001 | An operator whose role is the app's custom TOP role (`engineer`) reaches `GET /api/auth/admin/list-users`: the plane admits every admin-EQUIVALENT role | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-002 | The same operator reaches `POST /api/auth/admin/invite-user` through BOTH guards, answering neither 404 (middleware) nor 403 (`requireAdminCaller`)     | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-003 | A non-admin-equivalent role (`customer-member`) still receives **404** (never 403, never 200) on the same endpoints                                     | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-004 | The built-in `admin` role is unaffected on an app that declares no custom roles                                                                         | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-005 | The admin-equivalent operator IS painted "Change role"; its picker offers exactly `assignableRoleNames(app)`; the committed change takes effect         | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-006 | An admin-TIER but non-admin-equivalent operator (`admin-viewer`) keeps console READ, is 404d (never 403) on the plane, and is painted no write control  | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-007 | The write-boundary rails hold for the custom-top-role operator: 403 impersonating an admin-tier target, 400 unassignable role, 409 last admin           | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-008 | An admin-viewer reads a failed run, but retrying it answers the anonymous 404 byte for byte, and no second run is recorded                              | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-009 | An admin-viewer pausing or resuming an automation receives the anonymous 404, and both automations keep their state                                     | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-010 | An admin-viewer creating, editing, disabling, enabling or deleting a short link receives the anonymous 404, and every link resolves                     | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-011 | An admin-viewer reads a connection, but starting its authorization or disconnecting it answers the anonymous 404                                        | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-012 | An admin-viewer publishing or revoking a design-system share receives the anonymous 404, and the existing share survives                                | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-013 | An admin-viewer can still upload a file to a bucket from the console, the one operational write the read-only tier keeps                                | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-014 | The legacy operator role reads the console like an admin-viewer, and its pause answers the anonymous 404                                                | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-015 | An admin-editor still pauses an automation: the editor tier keeps every operational write                                                               | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-016 | Resending one invitation is limited to 10 per window per client address; the 11th answers 429 and sends no mail                                         | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-017 | An admin-viewer clearing the image transform cache is answered as a signed-in non-operator is, and the cache keeps its variants                         | ✅     |
| API-AUTH-ADMIN-PLANE-GUARD-018 | The console upload holds the size and type rules the bucket declares, answering what the public upload answers                                          | ✅     |

### Implementation Notes

- **One predicate.** Both guards consult `isAdminEquivalent(roleName, app)`
  (`src/domain/models/app/auth/roles/index.ts`), with the app config threaded in
  from `setupAuthRoutes` and `chainAdminInvitationRoutes`.
- **An affordance needs its own signal.** A control on the console is painted from
  `isAdminEquivalent(session.role, config.app)`, named for the capability it
  grants, never from the admin tier.
- **The role picker offers `assignableRoleNames(app)`**, the set
  `validateAssignableRole` accepts at the write boundary. A narrower picker would
  hide a valid role, and a wider one would offer a value guaranteed to 400.
- **Security (S1)**: every denial is **404**, never 403, the invitation handlers
  included.
- **Second contract — one editor guard, not per-route checks (DEC-293).** One
  `requireAdminEditor` middleware beside `requireAdminTier`: admitted iff
  `resolveDashboardTier(role, app) === 'admin-editor'`, otherwise the SAME 404
  JSON `makeAdminGuard` returns (the specs compare bytes with the anonymous
  answer). Mounted from one declarative list of editor-only method + path pairs
  in `admin-route-guards.ts`, in BOTH mirrors, so a new write route is one line
  in the file a reviewer already reads. Hono's `.use` is method-agnostic, so the
  guard checks `c.req.method` itself — the GET reads on the same paths stay open.
- **The OAuth callback is a write on a GET.** `GET /api/admin/connections/:name/callback`
  persists the exchanged token. It needs a `state` that only `authorize` mints,
  bound to the caller, so a tier refused `authorize` cannot complete it.
- **The resend budget keys per client address**, like every mail-sending auth
  route. The auth budget table is keyed by exact path; the resend path carries
  an id, so it is counted under one fixed key.

### Implementation References

- **Guard, auth routes**: `src/presentation/api/auth/better-auth-routes.ts` (`applyAdminRoleCheckMiddleware`, ~L129-160)
- **Guard, invitation routes**: `src/presentation/api/auth/admin-invitation-routes.ts` (`requireAdminCaller`, ~L72-91)
- **Canonical predicate**: `src/domain/models/app/auth/roles/index.ts` (`isAdminEquivalent`, `resolveAdminRole`, `assignableRoleNames`)
- **The literal predicate, which neither guard uses**: `src/domain/models/app/auth/permission-evaluation.ts` (`isAdminRole`)
- **Port contract**: `src/application/ports/repositories/auth/auth-repository.ts:150-156`
- **The read path**: `US-ADMIN-DASHBOARD-AUTH-ENDUSERS` — `docs/user-stories/as-business-admin/admin/dashboard/data-users.md`
- **Affordances and role picker**: `src/admin/config/pages/data/users.ts` (`/users`)
- **Console posture seam**: `src/presentation/api/admin/mounted-app-routes.ts` (`resolveAccess`)
- **Config the specs boot**: an app whose `auth.roles` declares `engineer` at level 80
- **E2E Spec**: `specs/authentication/admin-plane-role-guard.spec.ts`
- **Decision**: DEC-081 in `docs/user-stories/decisions.md`; DEC-293 for the read-only tier on operational writes
- **Tier guard (second contract)**: `src/presentation/api/middleware/auth.ts` (`requireAdminTier`), `src/presentation/api/middleware/admin-route-guards.ts` (the `/api/admin/*` registry)

---

## Out of scope

- Granting a NON-admin role any invite capability — that is `US-AUTH-SCOPED-INVITATIONS` (DEC-043), a different question.
- The invitation list/resend/revoke surface — `US-AUTH-INVITATION-LIFECYCLE`.
- The `admin-editor` / `admin-viewer` split for console READS: config is code-only, so both tiers read every console page (`isAdminTier`). The split on operational WRITES is in scope — see the second contract (DEC-293).

## Dependencies

- **`US-AUTH-ROLE-DEFINITIONS`** — supplies `app.auth.roles[]` and the level ordering `resolveAdminRole` reads.
- **`US-ADMIN-DASHBOARD-AUTH-ENDUSERS`** — the read side of the same plane.

---

## Regression Tests

| Spec ID                                   | Workflow                                                                                                                                      | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-AUTH-ADMIN-PLANE-GUARD-REGRESSION`   | A custom-top-role operator reaches the plane with its rails intact, lesser roles are still 404d, and no caller is painted a dead control      | `[ ]`  |
| `API-AUTH-ADMIN-PLANE-GUARD-REGRESSION-2` | A read-only operator reads every console surface but is refused every operational write as a stranger is, and invitation resends are budgeted | `[ ]`  |
| `API-AUTH-ADMIN-PLANE-GUARD-REGRESSION-3` | The storage writes hold the tier contract and the bucket rules                                                                                | ✅     |

---

## Coverage Summary

| User Story                     | Title                            | Spec Count               | Status  |
| ------------------------------ | -------------------------------- | ------------------------ | ------- |
| US-AUTH-ADMIN-PLANE-ROLE-GUARD | Admin-Plane Role Guard Agreement | 16 @spec + 2 @regression | Partial |
| **Total**                      |                                  | **18 tests**             |         |
