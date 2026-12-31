# Scoped (Tenant) Invitations

> **Feature Area**: Authentication — Invitations
> **Schema**: `src/domain/models/app/auth/roles/index.ts` (`RoleDefinitionSchema`, its `canInvite`)
> **Implementation**: `src/presentation/api/auth/admin-invitation-guard.ts` (`requireAdminCaller`), `src/application/use-cases/auth/admin-invitation.ts` (level ceiling + tenant binding)
> **API Routes**: `POST /api/auth/admin/invite-user`
> **E2E Specs**: `specs/authentication/scoped-invitations.spec.ts`
> **Status**: `[x]` Complete
> **Decisions**: DEC-043, DEC-102 (the design), DEC-1488 (an invitation to an account that can already sign in)

---

## Overview

A non-admin custom role may **invite users scoped to its own tenant**, without
escalating a role above its own. In an app with
`engineer(80) / customer-admin(40) / customer-member(20)`, where `customer-admin`
holds the grant:

| Caller            | Invited role      | Result                         |
| ----------------- | ----------------- | ------------------------------ |
| `customer-admin`  | `customer-member` | **200**, inside its own tenant |
| `customer-admin`  | `engineer`        | **404**                        |
| `customer-member` | `customer-member` | **404**                        |
| `engineer`        | `customer-member` | **200**                        |

**The tenant** is the set of records the inviter is granted:
`auth.scopeTables`, `system.user_access` and `$currentUser.assignments.<table>`,
which the row-level guard enforces. It is not a Better Auth organisation: an app
without `auth.organizations` has exactly one, which every account belongs to
(DEC-102 D2). Customers as separate organisations are `auth.organizations`
([Customer Organisations](./tenant-organizations.md)).

Example: a client portal where the client's own admin invites and manages members. See DEC-043.

---

## US-AUTH-SCOPED-INVITATIONS: A non-admin role can invite users scoped to its own tenant

**As a** developer building a multi-tenant app,
**I want to** grant a non-admin role (e.g. `customer-admin`) the capability to
invite users bounded to its own tenant,
**so that** a client admin can onboard their team without an operator, and
without ever escalating a role above their own or reaching another tenant.

### Behavior

- A role may be **granted** the invite capability via `auth.roles[].canInvite`.
  A granted role can invite users **at or below its own `level`**, and the
  invitee is bound to the inviter's tenant.
- **One endpoint.** `POST /api/auth/admin/invite-user` admits a
  caller who is admin-equivalent **or** whose role
  holds the grant and whose `level` is at or above the invited role's.
- **No escalation**: a granted role cannot invite a role above its own; the
  attempt is denied **404** and no user is created and no mail is sent.
- **Opt-in, default closed**: a role WITHOUT the grant cannot invite; denial is
  **404** (never 403) per S1 anti-enumeration.
- **The invitee inherits the inviter's `user_access` grants**, so on acceptance
  they land inside the inviter's tenant and no other — observable through the
  shipped row-level read guard.
- **One inherited grant per scope table.** An inviter may hold grants under
  several roles on one scope table; the invitee receives one grant over that
  table, under the invited role, naming every record any of them names — never
  two grants under the same role (DEC-655, `API-AUTH-SCOPED-INVITE-004`).

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                    | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-SCOPED-INVITE-001 | A granted role invites an end-user at or below its level, and the invitee lands INSIDE the inviter's tenant                                                                                                  | ✅     |
| API-AUTH-SCOPED-INVITE-002 | The same granted caller cannot invite ABOVE its own level: denied 404, and no user or invitation is created                                                                                                  | ✅     |
| API-AUTH-SCOPED-INVITE-003 | A role WITHOUT the grant cannot invite anyone (404 anti-enumeration), while a granted caller succeeds                                                                                                        | ✅     |
| API-AUTH-SCOPED-INVITE-004 | An inviter holding grants under two roles on one scope table passes the invitee one grant over that table, under the invited role, naming the union of their records; the inviter's own grants are unchanged | ✅     |
| API-AUTH-SCOPED-INVITE-005 | An invitation to an address whose account signs in by a mailed link is refused with 422, as one to an account with a password is: no invitation, no mail and no grant reach that account                     | ✅     |

Every criterion carries a **positive control in the same test**, so "a role without the grant is
refused" is told apart from "nobody but an admin may invite", and a refused escalation from a refused
invitation.

### The grant

`auth.roles[].canInvite: true` lets a role invite; it is off by default. The
**ceiling** comes from the existing `level`, the **tenant** from the existing
`auth.scopeTables` and `user_access`, and the **denial** is the existing 404.

### Implementation Notes

- **One guard, one endpoint.** `requireAdminCaller` (`admin-invitation-guard.ts`)
  admits both kinds of caller, so the invitation minting, the mail dispatch, the
  token and the accept path are one road.
- **Default-closed.** `canInvite` is false unless a role declares it.
- **The ceiling is judged against the caller's own role**, read from the database
  on the request. A role or a tenant the caller sends is never trusted.
- **Two separate checks.** `assignableRoleNames` answers "is this role a real
  name?"; the level comparison answers "may this caller grant it".
- **Invitations are `auth.verification` rows** whose identifier is
  `invitation:<token>` (`invitation-queries.ts`). The inviter's scope assignments
  travel in the JSON envelope of `verification.value`: internal storage, not
  AppSchema.

### Implementation References

- **Schema**: `src/domain/models/app/auth/roles/index.ts` (`RoleDefinitionSchema`)
- **The guard**: `src/presentation/api/auth/admin-invitation-guard.ts:85-105`
- **The handler**: `src/application/use-cases/auth/admin-invitation.ts:127-188`
- **The route**: `src/presentation/api/auth/admin-invitation-routes.ts:472`
- **Level helpers**: `resolveRoleLevel`, `resolveAdminRole`, `isAdminEquivalent` (`src/domain/models/app/auth/roles/index.ts`)
- **Tenancy**: `src/infrastructure/database/drizzle/schema/user-access.ts`, `src/domain/models/app/auth/index.ts` (`scopeTables`)
- **Green sibling specs (must stay green)**: `specs/user-management/admin-user-management/invite-user.spec.ts`, `specs/authentication/invitation-lifecycle.spec.ts`, `specs/authentication/admin-plane-role-guard.spec.ts`
- **E2E Spec**: `specs/authentication/scoped-invitations.spec.ts`
- **Decisions**: DEC-006 (registration-control future extension), DEC-043 and DEC-102 in `docs/user-stories/decisions.md`

---

## Out of scope

- An `invite` value on `AuthActionSchema.method` (a page/form-triggerable invite action) — independently useful, not a prerequisite.
- Customers as separate organisations, which is `auth.organizations` (`tenant-organizations.md`, `organization-members.md`). This story binds an invitee to records of one organisation.

---

## Regression Tests

| Spec ID                             | Workflow                                                                                                       | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------ |
| `API-AUTH-SCOPED-INVITE-REGRESSION` | A granted role invites into its own tenant, cannot escalate, ungranted roles stay denied, invitee lands scoped | `[x]`  |

---

## Coverage Summary

| User Story                 | Title                       | Spec Count              | Status   |
| -------------------------- | --------------------------- | ----------------------- | -------- |
| US-AUTH-SCOPED-INVITATIONS | Scoped (Tenant) Invitations | 5 @spec + 1 @regression | Complete |
| **Total**                  |                             | **6 tests**             |          |
