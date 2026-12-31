# Admin Invitation Flow

> **Feature Area**: Authentication — Admin-issued, passwordless customer onboarding
> **Schema**: `src/domain/models/app/auth/email-templates.ts`, `src/domain/models/app/auth/index.ts` (`invitationTokenExpiry`)
> **API Routes**: `POST /api/auth/admin/invite-user`, `POST /api/auth/admin/accept-invitation` + public page `/accept-invitation`
> **E2E Specs**: `specs/user-management/admin-user-management/invite-user.spec.ts`

---

## Overview

The admin endpoint `POST /api/auth/admin/create-user` requires the admin to choose the customer's password upfront and sends NO email. That model is unsuitable for proper customer onboarding — an admin should not know a customer's password, and customers should be told they have an account in the first place.

The **passwordless invitation flow** beside it:

1. Lets the admin issue an invitation with `{ email, name, role }` (no password).
2. Sends an invitation email containing an absolute URL with a single-use token.
3. Lets the customer click the link, set their own password at `/accept-invitation?token=...`, and lands them in an authenticated session.

Assigning the invited user to a tenant scope (creating a `user_access` row) is a separate step, through the standard records API. An admin can invite a customer and assign them later, or assign first and invite when access is needed.

---

## Why a separate endpoint instead of reusing Better Auth `admin/create-user`?

Better Auth's `admin/create-user` requires `password` and accepts no `sendInvitation` flag. Adding email-on-creation via a hook would (a) make every admin-created user receive an email — accounts created via `adminBootstrap` included — and (b) leak the admin-chosen password through the success response. A dedicated endpoint keeps the two flows orthogonal:

- `POST /api/auth/admin/create-user` — admin-controlled password, no email.
- `POST /api/auth/admin/invite-user` — customer-controlled password via single-use token, email sent.

---

## Why not reuse Better Auth's `organization` plugin invitations?

Better Auth's `organization` plugin ships with an `invitation` table (`auth.invitation` in `src/infrastructure/auth/better-auth/schema.ts`). Sovrium configures the org plugin **1:1 with the app** (every Sovrium app IS one organization, non-configurable — see `src/infrastructure/auth/better-auth/plugins/organization.ts`), so org-level invitations imply a multi-org model that Sovrium does not expose. Tokens for the admin invitation flow instead reuse the `auth.verification` table — same shape Better Auth uses for password reset and email verification — with the identifier prefix `invitation:` and the configured TTL written to `expires_at`.

---

## US-USER-MGMT-ADMIN-INVITATION-FLOW: Admin-issued passwordless invitation

**As a** business admin,
**I want to** invite users by email so they can set their own password,
**so that** I can onboard customers properly without choosing or sharing their credentials.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  # Optional: override the default 72h token lifetime
  invitationTokenExpiry: '72h' # accepts '30s' / '15m' / '72h' / '7d' / number-of-ms

  # Optional: customise the invitation email; falls back to a sensible default
  emailTemplates:
    invitation:
      subject: 'You are invited to join, $name'
      text: |
        Hi $name,

        $inviterName invited you to join.
        Click the link below to set your password:
          $url

        This invitation was sent to $email and expires in 72 hours.
      html: |
        <p>Hi $name,</p>
        <p>$inviterName invited you. <a href="$url">Set your password</a>.</p>
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                                                                                             | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-INVITE-001                 | `POST /api/auth/admin/invite-user` accepts `{ email, name, role }` (no password) and returns 200 with `{ user, invitationSent: true }`                                                                                                                                                                                                                                                                | ✅     |
| API-AUTH-ADMIN-INVITE-002                 | Sends an email via `emailTemplates.invitation` with `$name` / `$url` / `$email` / `$inviterName` substitution; falls back to a sensible default template when the slot is omitted                                                                                                                                                                                                                     | ✅     |
| API-AUTH-ADMIN-INVITE-003                 | `$url` points at a public `/accept-invitation?token=...` page; the customer can set a password there and lands authenticated on success                                                                                                                                                                                                                                                               | ✅     |
| API-AUTH-ADMIN-INVITE-004                 | Tokens expire after `auth.invitationTokenExpiry` (default 72h) and are single-use (consumed on first successful accept; replays return 400/410)                                                                                                                                                                                                                                                       | ✅     |
| API-AUTH-ADMIN-INVITE-005                 | Returns 401 (unauth) / 404 (non-admin) on the invite endpoint; returns 422 when the email already maps to a fully-onboarded user (re-invitations of pending tokens are allowed and replace the prior)                                                                                                                                                                                                 | ✅     |
| API-AUTH-ADMIN-INVITE-006                 | `auth.allowSignUp: false` does NOT block this endpoint (parity with `admin/create-user`); admin-driven user creation is always available when auth is configured                                                                                                                                                                                                                                      | ✅     |
| API-AUTH-ADMIN-INVITE-007                 | The accept-invitation page is a POST form whose Accept button waits for the page script: a password chosen before the script has run reaches no address, and the invitation is accepted once it runs                                                                                                                                                                                                  | ✅     |
| API-AUTH-ADMIN-INVITE-REGRESSION          | Engineer signs in → invites customer → email captured (Mailpit) → customer clicks link → sets password → authenticated session established; full happy-path                                                                                                                                                                                                                                           | ✅     |
| API-AUTH-ADMIN-INVITE-REGRESSION-2        | An invitee never sends the password they chose through the address                                                                                                                                                                                                                                                                                                                                    | [ ]    |
| API-AUTH-ADMIN-INVITE-008                 | On a French-only app, the default invitation email is written in French (subject, greeting, the inviter, the one-use warning) and still carries the accept-invitation link                                                                                                                                                                                                                            | ✅     |
| API-AUTH-ADMIN-INVITE-009                 | Inviting an address that already belongs to a member is refused `422 EMAIL_ALREADY_REGISTERED` with an `errors` entry naming `email`, in the inviting admin's console language: "This address already belongs to a member. They can reset their password from the sign-in page." / « Cette adresse appartient déjà à un membre. Il peut réinitialiser son mot de passe depuis la page de connexion. » | ✅     |
| API-AUTH-ADMIN-INVITE-LANGUAGE-REGRESSION | The default invitation is written in the app language                                                                                                                                                                                                                                                                                                                                                 | [ ]    |

### Implementation References

- **Domain schema**: `src/domain/models/app/auth/index.ts` (`invitationTokenExpiry` field), `src/domain/models/app/auth/email-templates.ts` (`invitation` template slot with `$name` / `$url` / `$email` / `$inviterName` substitution)
- **API endpoints**: `POST /api/auth/admin/invite-user` (issue invitation), `POST /api/auth/admin/accept-invitation` (consume token + set password), `GET /accept-invitation` (public page rendering the password form)
- **Token storage**: `auth.verification` table of the Better Auth schema (`src/infrastructure/auth/better-auth/schema.ts`) — identifier prefix `invitation:<userId>`
- **Email transport**: Nodemailer SMTP service (see `docs/infrastructure/email/nodemailer.md`)
- **E2E spec**: `specs/user-management/admin-user-management/invite-user.spec.ts`

### Implementation Notes

- **Token storage**: `auth.verification`, with identifier `invitation:<userId>`.
- **User row creation**: The placeholder user row is created at invite time (so the email can carry an embedded ID and an admin can pre-create `user_access` if desired). The `account` row (which carries the password hash) is created at accept time.
- **Email transport**: Uses Sovrium's email service (Nodemailer SMTP); honours `emailTemplates` with the same `$variable` substitution conventions documented in `email-templates.ts`.
- **404 vs 400/410 on bad tokens**: Token-not-found returns 400 (matches Better Auth's verification-token semantics). Expired-or-consumed returns 410.
- **Accept page**: A public route — no session required to load it (the token IS the credential). After successful accept, the response sets the session cookie just like `/api/auth/sign-in/email` would.

### Cross-references

- **`user_access` junction** (`docs/user-stories/.../user-access-junction.md`, `specs/tables/permissions/user-access-junction.spec.ts`) — assignment of the invited user to a client or a project is a SEPARATE step. This story onboards the user; assignment is performed via standard records-API on `user_access` after the invitation accept (or before — an admin may pre-assign and invite later).
- **`admin-user-management.md`** (peer file in this directory) — covers `create-user`, `list-users`, `set-role`, `set-user-password`, `impersonate-user`, and friends. The invitation flow complements those endpoints; it does not replace them.
