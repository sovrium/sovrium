# Invitation Lifecycle (list / resend / revoke)

> **Feature Area**: Authentication — Admin invitations
> **Implementation**: `src/presentation/api/auth/admin-invitation-routes.ts`, `src/infrastructure/auth/better-auth/invitation-queries.ts`
> **Schema**: `src/domain/models/api/admin/invitations/` (list envelope + revoke/resend request/response)
> **API Routes**: `GET /api/admin/invitations`, `POST /api/admin/invitations/:token/resend`, `DELETE /api/admin/invitations/:token`
> **E2E Specs**: `specs/authentication/invitation-lifecycle.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

An administrator lists the outstanding invitations, sends one again, and takes
one back. The console affordance is `-008`.

| Capability | Endpoint                                 | Ships? |
| ---------- | ---------------------------------------- | ------ |
| Invite     | `POST /api/auth/admin/invite-user`       | ✅     |
| Accept     | `POST /api/auth/admin/accept-invitation` | ✅     |
| **List**   | `GET /api/admin/invitations`             | ✅     |
| **Resend** | `POST /api/admin/invitations/:id/resend` | ✅     |
| **Revoke** | `DELETE /api/admin/invitations/:id`      | ✅     |

Invitations are persisted as rows in Better Auth's `verification` table with
`identifier = 'invitation:<token>'` and `value = <userId>`
(`invitation-queries.ts:20-88`). The read helpers that exist —
`findInvitationToken`, `deleteInvitationToken`, `deletePendingInvitationsForUser`
— are keyed by token or user id and called **only internally** (the last one on
re-invite). Pending invitations are listed through an API
surface of their own, so an operator who hears nothing back sees whether the
invitation exists, is expired, or was already accepted.

The invitation mailer does not fail the invitation when its message cannot be sent, so the list
is where an operator sees that an invitation is still waiting.

---

## US-AUTH-INVITATION-LIFECYCLE: an operator can see, resend, and revoke pending invitations

**As a** Sovrium operator who has invited someone,
**I want to** see every invitation still outstanding and either send it again or
take it back,
**so that** an invitation that never arrived is recoverable, and one sent to the
wrong address is not a permanent standing grant.

### Behavior

- **List** returns every invitation not yet accepted or expired, each carrying the
  invited email, the intended role, who issued it, when, and when it expires. It
  never returns the token itself — a listable token is a listable credential.
- **Resend** re-issues the delivery for an existing invitation under a rotated
  token (DEC-081), which matches the single-use store.
- **Revoke** deletes the pending row, after which the invitation link is inert:
  a subsequent accept receives the same answer as a token that never existed.
- **Expired invitations** are visible as expired rather than silently absent —
  "it expired" and "it was never sent" are different operator problems.
- **Guard**: admin-tier only, denials **404** (S1, never 403).

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                               | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-INVITE-LIFECYCLE-001 | `GET /api/admin/invitations` lists a pending invitation with its email, role, issuer, issued-at and expiry, and never the token                                                                                                                                                                                         | ✅     |
| API-AUTH-INVITE-LIFECYCLE-002 | An accepted invitation leaves the pending list (accept consumes the row)                                                                                                                                                                                                                                                | ✅     |
| API-AUTH-INVITE-LIFECYCLE-003 | An expired invitation is listed AS expired, not silently omitted, so "expired" and "never sent" stay distinguishable                                                                                                                                                                                                    | ✅     |
| API-AUTH-INVITE-LIFECYCLE-004 | `POST /api/admin/invitations/:token/resend` re-issues delivery for a pending invitation and the invitation remains acceptable                                                                                                                                                                                           | ✅     |
| API-AUTH-INVITE-LIFECYCLE-005 | `DELETE /api/admin/invitations/:token` revokes it: the row is gone and a subsequent accept with that token is refused                                                                                                                                                                                                   | ✅     |
| API-AUTH-INVITE-LIFECYCLE-006 | A non-admin-tier caller receives **404** on all three endpoints (S1 anti-enumeration, never 403)                                                                                                                                                                                                                        | ✅     |
| API-AUTH-INVITE-LIFECYCLE-007 | An invitation may only carry a role in `assignableRoleNames(app)`; an unassignable role is refused with **400** and mints no token                                                                                                                                                                                      | ✅     |
| API-AUTH-INVITE-LIFECYCLE-008 | The console invite affordance offers exactly the app's assignable roles, shows the invitation pending, and a console revoke makes the emailed link inert                                                                                                                                                                | ✅     |
| API-AUTH-INVITE-LIFECYCLE-009 | The emailed invitation link, issued or resent, names this instance (`BASE_URL`, else the address the server is bound to), never the `Origin` or `Referer` the inviter's client sent                                                                                                                                     | ✅     |
| API-AUTH-INVITE-LIFECYCLE-010 | An invitation sent from the console before the page scripts have run puts no address in the URL and invites nobody (the invite form is a POST form whose submit stays disabled until the scripts have wired it), and goes out as usual once they have                                                                   | ✅     |
| API-AUTH-INVITE-LIFECYCLE-011 | An account whose invitation is not accepted yet cannot be signed in to by a mailed sign-in link or a password reset: both requests answer as for any address, nothing reaches the invitee's mailbox but the invitation, no session opens, and accepting the invitation still signs the invitee in with the invited role | ✅     |
| API-AUTH-INVITE-LIFECYCLE-012 | Revoking an invitation, or declining it from its link, removes the account it provisioned: the address is no longer in the user directory, a sign-in link or a reset for it mails nothing and opens no session, and the address can be invited again and accepted as usual                                              | ✅     |
| API-AUTH-INVITE-LIFECYCLE-013 | An expired invitation stays listed as expired and its link answers `410`, even after the instance has served other sign-in links and resets; its account stays closed to every mailed road, and a resend makes the invitation acceptable again                                                                          | ✅     |
| API-AUTH-INVITE-LIFECYCLE-014 | Revoking an invitation whose account already got in another way bans that account and ends every session it holds: an open session answers `401`, the directory shows the account banned, and a new sign-in link opens nothing                                                                                          | ✅     |
| API-AUTH-INVITE-LIFECYCLE-015 | Declining an invitation from its link, for an account that can already be signed in to, removes only the invitation: the account is not banned, keeps its role and its open sessions, and can still sign in                                                                                                             | ✅     |
| API-AUTH-INVITE-LIFECYCLE-016 | Declining through an expired invitation link, for an account that can already be signed in to, leaves the account untouched as well                                                                                                                                                                                     | ✅     |
| API-AUTH-INVITE-LIFECYCLE-017 | Revoking an invitation whose account is the last administrator able to sign in is refused with `409` and bans nobody: the administrator stays signed in with her role                                                                                                                                                   | ✅     |
| API-AUTH-INVITE-LIFECYCLE-018 | With sign-up open, an address whose invitation was revoked can sign up like any other: it gets a new account with the app's default role, not the invited role or the account the invitation provisioned                                                                                                                | ✅     |
| API-AUTH-INVITE-LIFECYCLE-019 | A sign-in link issued for an address before it was invited, followed once the invitation is pending, opens no session and leaves the address unconfirmed, and the invitation still accepts                                                                                                                              | ✅     |
| API-AUTH-INVITE-LIFECYCLE-020 | An account that existed before it was invited survives a decline through the invitation link, live or expired, and a revoke, with its records: only the invitation goes                                                                                                                                                 | ✅     |
| API-AUTH-INVITE-LIFECYCLE-021 | Revoking an invitation whose account already got in another way writes one "banned" entry on the audit trail, acted by the administrator, with no end and the cause `invitation_revoked`; a revoke that erases the account writes none                                                                                  | ✅     |
| API-AUTH-INVITE-LIFECYCLE-022 | Declining an invitation whose account the decline bans writes one "banned" entry on the audit trail, acted by that account, with no end and the cause `invitation_declined`                                                                                                                                             | ✅     |
| API-AUTH-INVITE-LIFECYCLE-023 | With no `BASE_URL`, the emailed invitation link, issued or resent, carries the address the server is bound to, the one every other mail of the engine carries, whatever host the request was addressed to, behind a declared proxy or not                                                                               | ✅     |

### Implementation Notes

- **One admin rule.** The console page and the invite route agree on
  `isAdminEquivalent` (`US-AUTH-ADMIN-PLANE-ROLE-GUARD`), so an operator who sees
  the page can use it; the deny is 404.
- **The invitation path holds the closed role vocabulary (AC-007).**
  `invite-user` is a Sovrium-owned Hono route chained ahead of Better Auth, so
  these endpoints and the invite endpoint enforce `isAssignableRole(role, app)`
  themselves, the predicate `set-role` uses, which is also the set the console
  picker offers.
- **The store is a general-purpose token table.** `verification` also holds
  password-reset and email-verification rows; the `invitation:` prefix is the only
  segregation. The list query filters on that prefix.
- **The row is thin.** It carries `{ identifier, value = userId, expiresAt }` and
  no invited email, role, or issuer: those come from the joined `user` row.
- **Never return the token.** The list is an operator surface; a token in it is a
  credential in a log, a screenshot, and a browser history entry.
- **OpenAPI**: these routes and the two invite endpoints are in the catalogue.
- **Shape**: admin-tier guard, 404 on denial, and a response shaped through an
  Effect Schema in `src/domain/models/api/`, never raw rows.

### The link names this instance (`-009`)

The link's base is `BASE_URL`, else the address the server is bound to (`ServerOrigin`), the address every other mail the engine sends names (a password reset, a sign-in link, an approval). It holds on an invitation's issue and on its lifecycle resend (DEC-1796 point 3, `-023`). Nothing the request carries, its `Host`, `Origin` and `Referer` included, plays a part (DEC-215 point 6).

### The console invite form before its scripts run (`-010`)

The invite form on `/_admin/users?tab=invitations` sends through the page script and puts nothing the operator typed into the URL, even when it is submitted before that script has run. The form is the platform's endpoint form (`APP-PAGES-FORM-ENDPOINT-014` pins the rule for every endpoint form); this criterion holds the console to it on the page an operator actually uses.

### The invitation is the only way into its account (`-011` to `-014`)

The account an invitation provisions holds the invited role from the start, so that acceptance can attach a password to it. These criteria hold that the invitation stays the only way in until it is accepted, and that taking the invitation back takes the access with it. An expired invitation stays listed as expired, with `410` on its link, whatever other sign-in tokens are used on the instance (`-003`, `-013`).

Until acceptance, every other sign-in road is closed to the account and mails it nothing; a revoke or a decline deletes the account when it has no way in of its own, and bans it and ends its sessions when it has one; expiry changes nothing for the account and keeps the invitation listed (DEC-1630).

A decline never closes an account that can already be signed in to, live or expired link alike; a revoke that would ban the last administrator able to sign in is refused with `409`; with sign-up open, a revoked address may sign up anew with the default role; and the verify roads (a sign-in link, a mailed code, an address-confirmation link, a phone code) refuse an account waiting on its invitation before they change anything, whenever the token was issued (DEC-1630 A1, `-015` to `-019`).

- "Provisioned by an invitation and not accepted" is read from the invitation row, which outlives its expiry.
- The mailed roads pass through gates: `mayReceiveLink` in `src/infrastructure/auth/better-auth/plugins/magic-link.ts`, the reset sender in `email-handlers.ts`, the census in `account-opening-routes.ts` and `account-creation-guard.ts`.
- Revoke and decline both go through `deleteInvitation` in `src/application/use-cases/auth/admin-invitation-lifecycle.ts`, so the console row action and the API route are one road.

### A withdrawal that bans is on the audit trail (`-021`, `-022`)

A revoke or a decline that bans the account (it got in another way before accepting) writes the same "banned" entry any other ban writes, with the cause that made it: the administrator for a revoke, the account itself for a decline made from its link. The ban also ends the account's AI connections, recorded on the trail as `US-AI-MCP-SERVER-AUTH-OAUTH` -046 and -047 describe.

### Implementation References

- **Existing endpoints**: `src/presentation/api/auth/admin-invitation-routes.ts` (`POST …/invite-user` L465, `POST …/accept-invitation` L466)
- **Persistence**: `src/infrastructure/auth/better-auth/invitation-queries.ts` (`INVITATION_IDENTIFIER_PREFIX`, `insertInvitationToken`, `findInvitationToken`, `deleteInvitationToken`, `deletePendingInvitationsForUser`)
- **Table**: Better Auth `verification` — `src/infrastructure/auth/better-auth/schema-tables.ts` (pg) / `src/infrastructure/database/drizzle/schema-sqlite.ts`
- **Guard precedent**: `requireAdminTier` wiring in `src/presentation/api/compose-api-routes.ts`
- **E2E Spec**: `specs/authentication/invitation-lifecycle.spec.ts`
- **Decision**: DEC-081 in `docs/user-stories/decisions.md`

---

## Out of scope

- Granting a NON-admin role the right to invite — `US-AUTH-SCOPED-INVITATIONS` (DEC-043).
- The `/_admin` pending-invitation console surface itself — it is `-008`.

## Dependencies

- **`US-AUTH-ADMIN-PLANE-ROLE-GUARD`** — the admin rule this plane shares (see Implementation Notes).
- **`US-AUTH-SESSION-MANAGEMENT`** — the invited user's first session on accept.

---

## Regression Tests

| Spec ID                                  | Workflow                                                                                              | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------ |
| `API-AUTH-INVITE-LIFECYCLE-REGRESSION`   | Invite two people, list both, resend one, revoke the other, accept the resent one, list empties again | `[ ]`  |
| `API-AUTH-INVITE-LIFECYCLE-REGRESSION-2` | An invitee always receives a link to this instance                                                    | `[ ]`  |
| `API-AUTH-INVITE-LIFECYCLE-REGRESSION-3` | A console invitation sent before the scripts run leaks no address, and goes out once they run         | `[ ]`  |

---

## Coverage Summary

| User Story                   | Title                | Spec Count               | Status  |
| ---------------------------- | -------------------- | ------------------------ | ------- |
| US-AUTH-INVITATION-LIFECYCLE | Invitation Lifecycle | 11 @spec + 3 @regression | Partial |
| **Total**                    |                      | **13 tests**             |         |
