# Trigger Type: Auth

> **Feature Area**: Automations - Auth Trigger
> **Schema**: `src/domain/models/app/automations/trigger/auth.ts`

## US-AUTOMATIONS-TRIGGERS-AUTH: Auth Trigger

**As a** developer,
**I want to** configure auth triggers that fire on authentication events,
**so that** automations can respond to user sign-up, sign-in, and other auth lifecycle events.

### Overview

The auth trigger listens for authentication events managed by Better Auth. It supports `signUp`, `signIn`, `signOut`, `passwordReset`, `emailVerified`, and `invitationAccepted` events. The app schema must have an `auth` configuration for auth triggers to be valid. This enables common workflows like welcome emails, activity logging, and onboarding sequences.

### Configuration

```yaml
automations:
  # Welcome email on sign-up
  - name: welcome-flow
    trigger:
      type: auth
      events: [signUp]

  # Log all sign-in activity
  - name: login-audit
    trigger:
      type: auth
      events: [signIn]

  # Handle multiple auth events
  - name: auth-activity-tracker
    trigger:
      type: auth
      events: [signUp, signIn, signOut]

  # Post-verification onboarding
  - name: verified-user-onboarding
    trigger:
      type: auth
      events: [emailVerified]

  # Onboard an invited contact the moment they accept
  - name: client-onboarding
    trigger:
      type: auth
      events: [invitationAccepted]
```

### Supported Auth Events

| Event                | Fires when                                                                                                                                                                                        | Does not fire when                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `signUp`             | An account is created — by the sign-up form, a first magic link, or a first single sign-on                                                                                                        | —                                                                                                                                         |
| `signIn`             | A sign-in way opens a session: a password, a followed magic link, a single sign-on or social callback, a passkey, a completed second factor — including the first single sign-on of a new account | The sign-up form opens its own session; a sign-in is refused; a magic link is only asked for                                              |
| `signOut`            | The person signs out                                                                                                                                                                              | A session is revoked, banned, or expires; a sign-out arrives with no session                                                              |
| `passwordReset`      | A password reset is completed with a valid link                                                                                                                                                   | A reset is only asked for; the link is invalid or expired                                                                                 |
| `emailVerified`      | The address becomes verified                                                                                                                                                                      | The account is updated later, its address already verified                                                                                |
| `invitationAccepted` | An invited person sets their password through their invitation link, once per invitation                                                                                                          | The link is invalid, expired, revoked or already used; the invitation is only sent (sending it creates the account, which fires `signUp`) |

### Trigger Data Context

When fired, the auth trigger provides the following data to downstream actions:

| Property | Type   | Description                         |
| -------- | ------ | ----------------------------------- |
| `event`  | string | The auth event that fired           |
| `user`   | object | User object (id, email, name, role) |

`invitationAccepted` carries three more properties:

| Property              | Type           | Description                                                                                    |
| --------------------- | -------------- | ---------------------------------------------------------------------------------------------- |
| `role`                | string         | The role the account holds once the invitation is accepted                                     |
| `invitedBy`           | object or null | The person who sent the invitation (`id`, `email`, `name`); `null` when no sender was recorded |
| `invitationCreatedAt` | string         | When the invitation was sent (ISO 8601)                                                        |

### Accepting an Invitation Fires Up to Three Events

Accepting an invitation proves the person controls the address and signs them in, so it can fire three events, always in this order:

1. `emailVerified` — when the acceptance verifies an address that was not verified yet;
2. `invitationAccepted` — once, for that invitation;
3. `signIn` — when the acceptance opens the person's session.

An automation that onboards invited people listens to `invitationAccepted` alone: `signIn` fires again at every later sign-in, and `emailVerified` does not fire for an address that was already verified. Accepting does not fire `signUp`: the account was created when the invitation was sent.

The payload never carries a secret: no session token, no magic-link or reset token, no password. The run history keeps the trigger data, and anyone who may read it must not be able to sign in as the person it names. There is no `session` object for that reason.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-AUTH-001        | Auth trigger fires on signUp/signIn/etc events                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-002        | Auth trigger requires auth config in app schema                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-SQLITE-001 | Auth trigger fires under the SQLite engine and the auth action-handler `users` lookup (`application/use-cases/automations/action-handlers/auth.ts:63,86-88`) resolves user metadata                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-003        | A password sign-in fires signIn once with the account, a refused one fires nothing, and the payload carries no secret                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-004        | Following a magic link fires signIn once, asking for one fires nothing, and the link token stays out of the payload                                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-005        | A single sign-on sign-in fires signIn once, and the first one fires signUp as well                                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-006        | Signing out fires signOut once with the account, while revoking another session or signing out twice fires nothing                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-007        | Completing a password reset fires passwordReset once, while asking for one or using a bad link fires nothing                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-008        | emailVerified fires once when the address is verified, and not again when the account is updated later                                                                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-009        | Accepting an invitation fires invitationAccepted once with the account, its role, who invited it and when, while an invalid, expired or already used link fires nothing, and the payload carries neither the link token nor the password | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-010        | Accepting an invitation fires emailVerified, then invitationAccepted, then signIn, and fires no emailVerified for an address that was already verified                                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-AUTH-011        | Two acceptances of one invitation sent at the same moment fire invitationAccepted exactly once                                                                                                                                           | ✅     |

### Regression Tests

| Spec ID                                | Workflow                                                                                             | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-AUTH-REGRESSION | The sign-in, sign-out, reset and verification events each fire once, for the account, with no secret | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/auth.ts`
- **Index**: `src/domain/models/app/automations/trigger/index.ts`
- **Dispatch**: `src/infrastructure/auth/better-auth/auth-request-hooks.ts` (sign-in, sign-out and reset, by path, after the endpoint answered), `src/infrastructure/auth/better-auth/auth-database-hooks.ts` (signUp, emailVerified), `src/application/use-cases/auth/admin-invitation.ts` (an acceptance's emailVerified and invitationAccepted)
