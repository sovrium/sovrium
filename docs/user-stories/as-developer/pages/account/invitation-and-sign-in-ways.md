# Invitation Page and Sign-in Ways

> **Feature Area**: Pages - Account Pages
> **Schema**: `src/domain/models/app/pages/invitation.ts`, `src/domain/models/app/pages/requires.ts`
> **E2E Specs**: `specs/pages/account/invitation-and-sign-in-ways.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A page declaring `invitation` exposes `$invitation.*` from the token in its address. `visibility.declares` accepts `auth.passkeys`, `auth.magicLink`, `auth.oauth`, `auth.sso` and `auth.signUp`.

The page declaring `invitation` is also where invitation emails send people: an invitation (and its resend) links to that page's path, with the token under the key `invitation.param` names (`token` by default). An app declaring no such page keeps the built-in `/accept-invitation`. When several pages declare `invitation`, the first one in `pages` is the one emails open.

`$invitation.workspace` names the app the way `$app.label` does (`atelier-marceau` reads `Atelier Marceau`). `$invitation.expiresAt` is a long date in the page's language and the instance's time zone (`SOVRIUM_TIMEZONE`, UTC by default) — `14 March 2031`, `14 mars 2031` —, `$invitation.expiresAt.relative` the time from now (`in 3 days`, `2 days ago`, `dans 3 jours`), and `$invitation.expiresAt.iso` the ISO 8601 instant for anything that needs the machine form.

---

## US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS: Invitation Page and Sign-in Ways

**As a** developer building the pages an invitee and a signing-in reader see,
**I want to** have an invitation page that knows who invited whom, and sign-in alternatives drawn only when the app offers them,
**so that** an invitee decides with the facts in front of her, and nobody meets a dead sign-in button.

### Configuration

```yaml
pages:
  - name: invite
    path: /invite
    invitation: { param: token }
    components:
      - type: text
        element: h1
        content: $invitation.inviter.name invited you to $invitation.workspace
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                  | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ACCOUNT-INVITATION-001        | Print who invited the reader, to what and as which role, from the token in the address                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-002        | Create the invitee’s account and sign her in when she accepts                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-003        | End the invitation when the invitee declines, and say a reused link is no longer valid                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-004        | Reveal nothing about an invitation when the token matches none                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-ACCOUNT-SIGN-IN-WAYS-001      | Draw only the sign-in ways and the sign-up link the app offers                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-ACCOUNT-SIGN-IN-WAYS-002      | Draw a forgot-password link only when the app has email-and-password sign-in and a page drawing the form that asks for a reset link — placed inline or through a template — and serve a page requiring that capability only then                                                                           | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-STATUS-001 | Print `$invitation.status` as pending for a live invitation, expired for one whose deadline has passed, and invalid for a token that names none                                                                                                                                                            | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-STATUS-002 | Answer each invitation link with its own invitation, read afresh, and never let a shared cache keep the page                                                                                                                                                                                               | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-005        | Accept and decline an invitation read from the query key the page declares with `invitation.param`, not only from `?token=`                                                                                                                                                                                | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-006        | Link the invitation email, and its resend, to the page the app declares for invitations                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-007        | Carry the token under the query key the invitation page declares                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-008        | Name the workspace the way `$app.label` does, not by its config slug                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-009        | Print the deadline as a date and as a relative time in the page language, and keep the instant under `.iso`                                                                                                                                                                                                | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-010        | Print the deadline in the language a French invitation page is written in                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-011        | Print `$invitation.role.isAdminTier` as `true` when the invited role reaches the operator console — a custom role included, not only one named `admin` — and `false` otherwise, so a visibility condition on it draws each invitee the line meant for her; a token that names no invitation prints nothing | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-012        | Show an inviter’s name written as markup as the words she typed, in a text block and inside an HTML block alike: the HTML block keeps its own markup and the name never becomes an element                                                                                                                 | ✅     |
| APP-PAGES-ACCOUNT-INVITATION-013        | Print the inviter’s name in the page title, which is text, and never write it into an analytics init script or a custom script or style element the page meta declares: those keep the reference as written                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/invitation.ts`
- **Schema**: `src/domain/models/app/pages/requires.ts`
- **E2E Spec**: `specs/pages/account/invitation-and-sign-in-ways.spec.ts`

## Regression Tests

| Spec ID                                     | Workflow                                                                                 | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-ACCOUNT-INVITATION-REGRESSION`   | An invitee reads her invitation, accepts it, and a forged link reveals nothing           | `[x]`  |
| `APP-PAGES-ACCOUNT-INVITATION-REGRESSION-2` | An invitation page tells a live, a lapsed and a forged link apart, afresh on every visit | `[ ]`  |
| `APP-PAGES-ACCOUNT-INVITATION-REGRESSION-3` | An invitee answers from a link whose token key the page renamed                          | `[x]`  |
| `APP-PAGES-ACCOUNT-INVITATION-REGRESSION-5` | A sign-in page offers a password reset only when the app has somewhere to ask for one    | `[x]`  |

---

## Coverage Summary

| User Story                                   | Title                            | Spec Count         | Status   |
| -------------------------------------------- | -------------------------------- | ------------------ | -------- |
| US-PAGES-ACCOUNT-INVITATION-AND-SIGN-IN-WAYS | Invitation Page and Sign-in Ways | 17 + 4 regressions | Complete |
