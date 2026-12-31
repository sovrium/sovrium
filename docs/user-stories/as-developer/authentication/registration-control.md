# Registration Control

> **Feature Area**: Authentication - Registration Control
> **Schema**: `src/domain/models/app/auth/index.ts`
> **E2E Specs**: `specs/api/auth/enforcement/registration-control.spec.ts`

---

## US-AUTH-REGISTRATION-CONTROL: Control User Registration Mode

**As a** developer building a Sovrium app,
**I want to** control whether users can self-register or only admins can create accounts,
**so that** I can restrict access to my application for internal tools, private communities, or enterprise deployments.

### Configuration

```yaml
# Closed registration (the default): admins, invitations and the
# AUTH_ADMIN_* bootstrap create accounts
auth:
  strategies:
    - type: emailAndPassword
  # allowSignUp defaults to false when omitted

# Open self-registration
auth:
  allowSignUp: true
  strategies:
    - type: emailAndPassword
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-REGCTL-001          | Sign-up is closed when `allowSignUp` is not specified: self-registration is refused with 400 and creates no account, while existing accounts sign in                                                                                     | ✅     |
| API-AUTH-REGCTL-002          | `allowSignUp: true` allows sign-up via email/password                                                                                                                                                                                    | ✅     |
| API-AUTH-REGCTL-003          | `allowSignUp: false` blocks sign-up via email/password with 400                                                                                                                                                                          | ✅     |
| API-AUTH-REGCTL-004          | `allowSignUp: false` still allows admin to create users                                                                                                                                                                                  | ✅     |
| API-AUTH-REGCTL-005          | `allowSignUp: false` still allows existing users to sign in                                                                                                                                                                              | ✅     |
| API-AUTH-REGCTL-006          | `allowSignUp: false` blocks sign-up via magic link                                                                                                                                                                                       | ✅     |
| API-AUTH-REGCTL-007          | Error response includes clear message when sign-up is disabled                                                                                                                                                                           | ✅     |
| API-AUTH-REGCTL-008          | Schema validation accepts boolean `allowSignUp` values                                                                                                                                                                                   | ✅     |
| API-AUTH-REGCTL-009          | Schema validation rejects invalid `allowSignUp` values                                                                                                                                                                                   | ✅     |
| API-AUTH-REGCTL-010          | With sign-up open and a table readable by the role new accounts receive, the server warns at boot that open sign-up exposes that table, and a stranger who signs up can indeed read its records                                          | ✅     |
| API-AUTH-REGCTL-011          | With sign-up closed, email OTP sends no sign-in code to an unknown address and never creates its account, and answers the request exactly as for an existing account; every social (OAuth) provider refuses a new identity the same way  | ✅     |
| API-AUTH-REGCTL-013          | With sign-up open and a bucket that leaves upload or download to any signed-in caller, the server warns at boot that open sign-up exposes that bucket, naming it and those operations; a stranger who signs up can indeed read its files | ✅     |
| API-AUTH-REGCTL-014          | With `allowSignUp` omitted, a page draws the part it reserves for closed sign-up instead of its sign-up link, and draws the link once `allowSignUp: true` opens sign-up                                                                  | ✅     |
| API-AUTH-REGCTL-015          | With `allowSignUp` omitted, a magic link asked for an address that has no account sends nothing and creates no account, while an existing account still receives its link                                                                | ✅     |
| API-AUTH-REGCTL-016          | With sign-up open, a newcomer signing up with an emailed code cannot choose an avatar URL: the sign-up is refused with 400 and the message the password sign-up gives, and no account is created                                         | ✅     |
| API-AUTH-REGCTL-017          | With sign-up open, a newcomer signing up with an emailed code cannot store a language the app does not declare: the sign-up is refused with 400 and no account is created                                                                | ✅     |
| API-AUTH-REGCTL-018          | With sign-up open, a newcomer signing up with an emailed code cannot set an operator-email switch (`notifyWeeklyDigest`, `notifyAutomationAlerts`): the sign-up is refused with 400 and no account is created                            | ✅     |
| API-AUTH-REGCTL-019          | With sign-up open, a name sent with an emailed-code sign-up is stored as plain text, its markup removed                                                                                                                                  | ✅     |
| API-AUTH-REGCTL-020          | With sign-up open, a name sent with a sign-in link that creates the account is stored as plain text, its markup removed                                                                                                                  | ✅     |
| API-AUTH-REGCTL-021          | With sign-up open, the password sign-up refuses either operator-email switch with 400 and creates no account                                                                                                                             | ✅     |
| API-AUTH-REGCTL-REGRESSION   | Registration control workflow completes successfully                                                                                                                                                                                     | ✅     |
| API-AUTH-REGCTL-REGRESSION-3 | Open registration exposing a bucket is announced at boot                                                                                                                                                                                 | ✅     |

### Behavior Matrix

| Scenario                                       | `allowSignUp: true`   | `allowSignUp: false` (default) |
| ---------------------------------------------- | --------------------- | ------------------------------ |
| `POST /api/auth/sign-up/email`                 | 200 OK (user created) | 400 Bad Request                |
| `POST /api/auth/magic-link/send` (new user)    | 200 OK (user created) | 400/403 (blocked)              |
| `POST /api/auth/sign-in/email` (existing user) | 200 OK                | 200 OK                         |
| `POST /api/auth/admin/create-user` (admin)     | 200 OK                | 200 OK                         |
| OAuth callback (new user)                      | Account created       | Blocked                        |
| OAuth callback (existing user)                 | Sign-in succeeds      | Sign-in succeeds               |
| Admin bootstrap via env vars                   | Works                 | Works                          |

### Implementation Notes

**Better Auth Integration**: Better Auth natively supports `disableSignUp: true` on:

- `emailAndPassword` configuration
- Magic link plugin
- One-tap plugin

The implementation maps `allowSignUp: false` to `disableSignUp: true` across all relevant Better Auth configurations. This is a direct boolean inversion.

**Status Code**: Better Auth returns HTTP **400 Bad Request** (not 403) when `disableSignUp: true` is set. The error response includes `{ message: "Email and password sign up is not enabled", code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" }`.

**Inspiration**:

- Better Auth: `disableSignUp: true` (boolean) on emailAndPassword config
- GitLab: Global `signup_enabled` boolean with optional admin approval
- Ghost CMS: Three modes (Anybody / Only people I invite / Nobody) -- Sovrium uses boolean (two modes)
- Budibase: Admin-only by default (no self-registration)
- Discourse: Separate `invite_only` and `must_approve_users` toggles

**Why Boolean Instead of Enum**: DEC-005 originally chose `registration: 'open' | 'admin-only'` for extensibility toward an `'invite-only'` mode. This was superseded by DEC-006 which switched to boolean because: (1) Better Auth itself uses a boolean (`disableSignUp`), (2) an invite-only mode would need its own `invitations:` schema section rather than a third enum value, (3) booleans are the industry standard (GitLab, Discourse, Better Auth), and (4) YAML `allowSignUp: false` is more intuitive than `registration: admin-only`.

**Joining by invitation**: an invitation and an invite link are roads of their own, not a third value on `allowSignUp`: see [Invitation Lifecycle](./invitation-lifecycle.md) and [Invite Links](./invite-links.md).

**Closed by default (API-AUTH-REGCTL-001, -014, -015)**: an omitted `allowSignUp` means closed, on every door the flag governs — email and password, magic link, email one-time codes, social providers, and SSO providers that do not set their own `allowSignUp` — and on the page capability `auth.signUp`, so a page draws a sign-up link only when sign-up is open. A public product writes `allowSignUp: true`. The reason is the composition of defaults: with open sign-up, a stranger receives an account on `defaultRole`, and reaches every table admitting `authenticated` or `member`; that is a choice an author writes, never a default.

**Open registration and table permissions (API-AUTH-REGCTL-010)**: with registration opened, every new account receives `defaultRole` (`member` unless configured). A table whose permissions admit `authenticated`, or name that role, is therefore readable — or writable — by anyone willing to create an account. That is sometimes the point (a community app) and often an oversight (an internal tool left on the default). Sovrium does not refuse the combination; it warns at every boot, naming the role, the tables and the operations, and the two ways to close it: `allowSignUp: false`, or permissions reserved to roles a new account does not receive.

**Open registration and bucket permissions (API-AUTH-REGCTL-013, DEC-284)**: the same warning names buckets. A bucket that declares no `upload`, or no `download` and is not `public`, lets any signed-in caller upload to it or read every file in it — and with open sign-up, "any signed-in caller" is anyone. The warning lists such a bucket by name with the operations a new account reaches (`contracts (upload, download)`), beside the tables, and leaves out a bucket whose declared permissions name roles a new account does not receive. Delete is not listed: an undeclared delete (DEC-284) reaches only the caller's own files. A public bucket's reads are not listed either — they are open to everyone, account or not, which is what `public` says.

### Implementation References

- **Schema**: `src/domain/models/app/auth/index.ts`
- **Decision**: DEC-005, DEC-006 in `docs/user-stories/decisions.md`

---

## Regression Tests

| Spec ID                      | Workflow                                    | Status |
| ---------------------------- | ------------------------------------------- | ------ |
| `API-AUTH-REGCTL-REGRESSION` | Registration control works with allowSignUp | ✅     |

---

## Coverage Summary

| User Story               | Title                          | Spec Count | Status   |
| ------------------------ | ------------------------------ | ---------- | -------- |
| US-AUTH-REGISTRATION-001 | Control User Registration Mode | 11         | Complete |
| **Total**                |                                | **11**     |          |

### E2E Test Coverage

| Spec Test ID                   | Description                                                                                   | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------- | ------ |
| `API-AUTH-REGCTL-001`          | Sign-up is closed when the `allowSignUp` field is omitted: closed registration is the default | ✅     |
| `API-AUTH-REGCTL-002`          | allowSignUp: true allows sign-up                                                              | ✅     |
| `API-AUTH-REGCTL-003`          | allowSignUp: false blocks sign-up with 400                                                    | ✅     |
| `API-AUTH-REGCTL-004`          | allowSignUp: false still allows admin to create                                               | ✅     |
| `API-AUTH-REGCTL-005`          | allowSignUp: false still allows sign-in                                                       | ✅     |
| `API-AUTH-REGCTL-006`          | allowSignUp: false blocks magic link sign-up                                                  | ✅     |
| `API-AUTH-REGCTL-007`          | Error response includes clear message                                                         | ✅     |
| `API-AUTH-REGCTL-008`          | Schema accepts valid allowSignUp values                                                       | ✅     |
| `API-AUTH-REGCTL-009`          | Schema rejects invalid allowSignUp values                                                     | ✅     |
| `API-AUTH-REGCTL-010`          | Open sign-up with a table the new-account role can read warns at boot                         | ✅     |
| `API-AUTH-REGCTL-013`          | Open sign-up with a bucket the new-account role can read or write warns at boot               | ✅     |
| `API-AUTH-REGCTL-REGRESSION`   | Registration control full workflow                                                            | ✅     |
| `API-AUTH-REGCTL-REGRESSION-3` | Open registration exposing a bucket is announced at boot                                      | ✅     |
