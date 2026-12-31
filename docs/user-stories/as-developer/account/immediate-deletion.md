# Immediate Account Deletion

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/infrastructure/auth/better-auth/` (Better Auth `deleteUser` wiring), `src/infrastructure/database/account-purge.ts` (the erasure)
> **Schema**: `src/domain/models/app/auth/auth.ts` (`auth.immediateAccountDeletion`)
> **API Routes**: `POST /api/auth/delete-user`, `GET /api/auth/delete-user/callback`
> **E2E Specs**: `specs/account/immediate-deletion.spec.ts`
> **Decision**: DEC-246

---

## Overview

A signed-in user can delete their own account **at once**, proving it by their
mailbox rather than by waiting out a grace period:

1. `POST /api/auth/delete-user` mails a single-use confirmation link to the
   account's own address and changes nothing else. The answer is
   `{ "success": true, "message": "Verification email sent" }`.
2. Following the link, in a browser signed in as that account, erases the
   account with the **same sweep as the scheduled purge** — every row the
   erasure census names, the address shed from the audit trail, live
   connections closed, sessions and credentials gone — and lands the browser on
   the request's `callbackURL` (default `/`), signed out.

This is the second door to the one erasure. The first, `POST /api/account/delete`
(`US-ACCOUNT-ACCOUNT-DELETION`), schedules the same sweep seven days out and
works without email. The two doors differ only in how the person proves intent;
what is erased is identical.

The door is open by default whenever the instance can send email. An app closes
it with `auth.immediateAccountDeletion: false`; the scheduled door stays open in
every configuration. The last admin who can sign in is refused on both doors.

---

## US-ACCOUNT-IMMEDIATE-DELETION: Immediate Account Deletion

**As a** developer,
**I want to** let my app's users delete their own account at once, confirmed
by a link mailed to them,
**so that** a person who wants to leave can do so without waiting a week, while
a stolen session alone can never erase an account.

**Status**: `[x]` Complete

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  # true by default; false closes the immediate door
  immediateAccountDeletion: true
  emailTemplates:
    accountDeletion:
      subject: 'Confirm your account deletion'
      html: '<p>To delete the account $email for good, <a href="$url">confirm here</a>.</p>'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                          | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-IMMEDIATE-DELETE-001        | A deletion request mails a confirmation link to the account and changes nothing yet                                                | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-002        | Following the link erases the account with the same sweep as the scheduled purge and lands on the callback URL                     | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-003        | After the erasure the credentials no longer sign in and the browser holds no session                                               | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-004        | A request that stands writes an `account.deletion.requested` entry, which stays on the trail without the address after the erasure | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-005        | The last admin who can sign in is refused with 409, and nothing is mailed, stored or ended                                         | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-006        | A link followed after the other admins were demoted is refused with 409 and erases nothing                                         | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-007        | A wrong password is refused with 400, and nothing is mailed, stored or ended                                                       | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-008        | With `immediateAccountDeletion` false the door answers 404 as if it did not exist, and mails nothing                               | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-009        | With no email transport the door answers 404 and stores nothing                                                                    | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-010        | An anonymous deletion request is refused with 401                                                                                  | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-011        | A link followed by another signed-in account is refused with 404 and erases no one                                                 | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-012        | Every outstanding deletion link goes with the account it was mailed for                                                            | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-013        | The scheduled door refuses the last admin with 409 and schedules nothing                                                           | ✅     |
| API-ACCOUNT-IMMEDIATE-DELETE-REGRESSION | A user deletes her account by mailed link, the last admin cannot, and a closed door stays closed                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/auth/auth.ts` → `ImmediateAccountDeletionSchema` (`auth.immediateAccountDeletion`)
- **Audit action**: `src/domain/models/api/admin/audit-log/action-catalog.ts` → `account.deletion.requested`
- **Wiring**: `src/infrastructure/auth/better-auth/auth.ts` (Better Auth `user.deleteUser`), `src/infrastructure/auth/better-auth/email-handlers.ts` (the confirmation-link mail)
- **Erasure**: `src/infrastructure/database/account-purge.ts` → `purgeAccount`
- **Scheduled door's rail**: `src/presentation/api/auth/account-routes.ts`

### Implementation Notes

- Better Auth's `user.deleteUser` is enabled with `sendDeleteAccountVerification`
  always set, so its immediate branch (password or fresh session, no mail) is
  never reached. A `password`, when the client sends one, is still checked first.
- The erasure is `purgeAccount`, run as Better Auth's `beforeDelete`, so
  Better Auth's own three deletes find nothing left.
- The last-admin rail runs at the request (a `before` hook, since `beforeDelete`
  does not run there) and again at the link (`beforeDelete`), counted as every
  other door counts it.
- The link lives 24 hours, is single-use, and works only for a session of the
  account it was mailed to; every other outcome is `404`.
- The erasure also deletes every outstanding `delete-account-*` verification row
  holding the user's id, on both doors.
