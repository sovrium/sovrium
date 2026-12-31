# Email & Password Authentication

> **Feature Area**: Authentication
> **Schema**: `src/domain/models/app/auth/`
> **API Routes**: `POST /api/auth/sign-up/email`, `POST /api/auth/sign-in/email`

---

## US-AUTH-EMAIL-PASSWORD-AUTH-CREDENTIALS-IDENTITY-LIFECYCLE: Credentials & Identity Lifecycle

**As a** developer building a Sovrium app,
**I want to** manage user credentials and profile identity end-to-end (register, sign in, update profile),
**so that** my users can create accounts, authenticate securely, and keep their account details current.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
      minPasswordLength: 8
```

### Acceptance Criteria

| Spec ID                                                                | Criterion                                                                                                                                                                                                                 | Status |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SIGN-UP-EMAIL-001                                             | User receives 200 OK with user data and session token on valid registration                                                                                                                                               | ✅     |
| API-AUTH-SIGN-UP-EMAIL-002                                             | Registration fails with 422 when name is missing                                                                                                                                                                          | ✅     |
| API-AUTH-SIGN-UP-EMAIL-003                                             | Registration fails with 400 when email is missing                                                                                                                                                                         | ✅     |
| API-AUTH-SIGN-UP-EMAIL-004                                             | Registration fails when password is missing                                                                                                                                                                               | ✅     |
| API-AUTH-SIGN-UP-EMAIL-005                                             | Registration fails with 400 for invalid email format                                                                                                                                                                      | ✅     |
| API-AUTH-SIGN-UP-EMAIL-006                                             | Registration fails with 400 when password is too short                                                                                                                                                                    | ✅     |
| API-AUTH-SIGN-UP-EMAIL-007                                             | Registration fails with 422 when email already exists                                                                                                                                                                     | ✅     |
| API-AUTH-SIGN-UP-EMAIL-008                                             | Email matching is case-insensitive (returns 422 for duplicate)                                                                                                                                                            | ✅     |
| API-AUTH-SIGN-UP-EMAIL-009                                             | XSS payloads in name field are sanitized                                                                                                                                                                                  | ✅     |
| API-AUTH-SIGN-UP-EMAIL-010                                             | Unicode characters in name are preserved correctly                                                                                                                                                                        | ✅     |
| API-AUTH-SIGN-IN-EMAIL-001                                             | User receives 200 OK with session token and user data on valid sign-in                                                                                                                                                    | ✅     |
| API-AUTH-SIGN-IN-EMAIL-002                                             | Sign-in fails with 400 when email is missing                                                                                                                                                                              | ✅     |
| API-AUTH-SIGN-IN-EMAIL-003                                             | Sign-in fails with 400 when password is missing                                                                                                                                                                           | ✅     |
| API-AUTH-SIGN-IN-EMAIL-004                                             | Sign-in fails with 400 for invalid email format                                                                                                                                                                           | ✅     |
| API-AUTH-SIGN-IN-EMAIL-005                                             | Sign-in fails with 401 for wrong password                                                                                                                                                                                 | ✅     |
| API-AUTH-SIGN-IN-EMAIL-006                                             | Sign-in fails with 401 for non-existent user                                                                                                                                                                              | ✅     |
| API-AUTH-SIGN-IN-EMAIL-007                                             | Email matching is case-insensitive                                                                                                                                                                                        | ✅     |
| API-AUTH-SIGN-IN-EMAIL-008                                             | RememberMe option extends session duration                                                                                                                                                                                | ✅     |
| API-AUTH-UPDATE-USER-001                                               | Returns 200 OK with the updated user data after a profile update                                                                                                                                                          | ✅     |
| API-AUTH-UPDATE-USER-002                                               | Returns 200 OK when updating name                                                                                                                                                                                         | ✅     |
| API-AUTH-UPDATE-USER-003                                               | Returns 401 when not authenticated                                                                                                                                                                                        | ✅     |
| API-AUTH-UPDATE-USER-004                                               | Stores special characters as typed and removes HTML tags from name                                                                                                                                                        | ✅     |
| API-AUTH-UPDATE-USER-005                                               | Preserves Unicode characters in name                                                                                                                                                                                      | ✅     |
| API-AUTH-UPDATE-USER-006                                               | Allows removing the optional profile image by setting it to null (200 OK, `user.image` becomes null)                                                                                                                      | ✅     |
| API-AUTH-UPDATE-USER-007                                               | Refuses a profile update that carries `role` with 400 `FIELD_NOT_ALLOWED`, and the role stays as it was                                                                                                                   | ✅     |
| API-AUTH-UPDATE-USER-008                                               | The profile update has one route, `POST /api/auth/update-user`: `PATCH /api/auth/user/update` answers the same 404 as any unknown route                                                                                   | ✅     |
| API-AUTH-SIGN-UP-EMAIL-019                                             | A refused sign-up shows one alert in Sovrium's words, in the page language, never saying that the address has an account                                                                                                  | ✅     |
| API-AUTH-SIGN-UP-EMAIL-020                                             | When the app requires address verification, a sign-up with an address that has an account answers as for a new address, with no session, and the owner receives one mail saying someone tried, with no link that signs in | ✅     |
| API-AUTH-EMAIL-PASSWORD-AUTH-CREDENTIALS-IDENTITY-LIFECYCLE-REGRESSION | User completes register -> sign-in -> profile update workflow                                                                                                                                                             | ✅     |
| API-AUTH-UPDATE-USER-REGRESSION-2                                      | The profile update has one documented route and no stub                                                                                                                                                                   | ✅     |

### Implementation References

- API routes: `specs/api/paths/auth/sign-up/email/post.json`, `specs/api/paths/auth/sign-in/email/post.json`, `specs/api/paths/auth/update-user/post.json`
- Schema: `src/domain/models/app/auth/`

---

## US-AUTH-EMAIL-PASSWORD-AUTH-EMAIL-VERIFICATION-LIFECYCLE: Email Verification Lifecycle

**As a** developer,
**I want to** manage the email verification lifecycle (require verification on sign-up, change email, verify token, resend verification email),
**so that** I can confirm email ownership, reduce spam accounts, and let users update or recover their verification status.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
      requireEmailVerification: true
```

`requireEmailVerification` defaults to `true` when the app also declares a federated way in — an `oauth` strategy (a social provider) or an `auth.sso` provider — and to `false` otherwise; a written value always wins (-016, -017, -018). A federated provider links an existing account by its email address, so an unverified password account squatting an address would otherwise receive the real owner's identity on their first federated sign-in.

### Acceptance Criteria

| Spec ID                                                              | Criterion                                                                                                                                                                                                                                                 | Status |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-SIGN-UP-EMAIL-011                                           | Verification email is sent when requireEmailVerification is enabled                                                                                                                                                                                       | ✅     |
| API-AUTH-SIGN-UP-EMAIL-012                                           | Sign-in is blocked before email is verified                                                                                                                                                                                                               | ✅     |
| API-AUTH-SIGN-UP-EMAIL-013                                           | Sign-in is allowed after email is verified                                                                                                                                                                                                                | ✅     |
| API-AUTH-SIGN-UP-EMAIL-014                                           | Protected resources are blocked without email verification                                                                                                                                                                                                | ✅     |
| API-AUTH-SIGN-UP-EMAIL-015                                           | Protected resources are accessible after email verification                                                                                                                                                                                               | ✅     |
| API-AUTH-SIGN-UP-EMAIL-016                                           | With a social sign-in provider declared and `requireEmailVerification` unset, a password account must verify its address before it signs in                                                                                                               | ✅     |
| API-AUTH-SIGN-UP-EMAIL-017                                           | With no federated provider, or with `requireEmailVerification: false` written beside one, an unverified password account signs in                                                                                                                         | ✅     |
| API-AUTH-SIGN-UP-EMAIL-018                                           | With an SSO provider declared and `requireEmailVerification` unset, a password account must verify its address before it signs in                                                                                                                         | ✅     |
| API-AUTH-CHANGE-EMAIL-001                                            | Returns 200 OK on successful email change                                                                                                                                                                                                                 | ✅     |
| API-AUTH-CHANGE-EMAIL-002                                            | Returns 400 Bad Request when `newEmail` is missing from the request body                                                                                                                                                                                  | ✅     |
| API-AUTH-CHANGE-EMAIL-003                                            | Returns 400 for invalid email format                                                                                                                                                                                                                      | ✅     |
| API-AUTH-CHANGE-EMAIL-004                                            | Returns 401 when not authenticated                                                                                                                                                                                                                        | ✅     |
| API-AUTH-CHANGE-EMAIL-005                                            | Returns 200 OK when email is already in use (enumeration protection -- no verification email sent)                                                                                                                                                        | ✅     |
| API-AUTH-CHANGE-EMAIL-006                                            | Handles same email gracefully                                                                                                                                                                                                                             | ✅     |
| API-AUTH-CHANGE-EMAIL-007                                            | Returns 200 OK for case-insensitive duplicate (enumeration protection)                                                                                                                                                                                    | ✅     |
| API-AUTH-CHANGE-EMAIL-008                                            | A verified account asks its current address to confirm the move first, naming the new address; only after that confirmation is the new address asked to verify itself, with a mail that is not a sign-up welcome, and only its own link moves the account | ✅     |
| API-AUTH-CHANGE-EMAIL-009                                            | A session opened longer ago than the fresh-session window (one day) is refused with 403 `SESSION_NOT_FRESH`, and the address stays unchanged                                                                                                              | ✅     |
| API-AUTH-VERIFY-EMAIL-001                                            | Returns 200 OK and marks email as verified on valid token                                                                                                                                                                                                 | ✅     |
| API-AUTH-VERIFY-EMAIL-002                                            | Returns 400 Bad Request without token                                                                                                                                                                                                                     | ✅     |
| API-AUTH-VERIFY-EMAIL-003                                            | Returns 401 Unauthorized with invalid token                                                                                                                                                                                                               | ✅     |
| API-AUTH-VERIFY-EMAIL-004                                            | Returns 401 Unauthorized with expired token                                                                                                                                                                                                               | ✅     |
| API-AUTH-VERIFY-EMAIL-005                                            | Returns 200 OK with already used token (idempotent)                                                                                                                                                                                                       | ✅     |
| API-AUTH-VERIFY-EMAIL-006                                            | Handles already verified email gracefully                                                                                                                                                                                                                 | ✅     |
| API-AUTH-SEND-VERIFICATION-EMAIL-001                                 | Returns 200 OK on successful email send                                                                                                                                                                                                                   | ✅     |
| API-AUTH-SEND-VERIFICATION-EMAIL-002                                 | Returns 400 Bad Request when email is missing                                                                                                                                                                                                             | ✅     |
| API-AUTH-SEND-VERIFICATION-EMAIL-003                                 | Returns 400 Bad Request with invalid email format                                                                                                                                                                                                         | ✅     |
| API-AUTH-SEND-VERIFICATION-EMAIL-004                                 | Handles already verified email gracefully                                                                                                                                                                                                                 | ✅     |
| API-AUTH-SEND-VERIFICATION-EMAIL-005                                 | Invalidates old token on new request                                                                                                                                                                                                                      | ✅     |
| API-AUTH-SEND-VERIFICATION-EMAIL-006                                 | Returns 200 OK for non-existent email (enumeration protection)                                                                                                                                                                                            | ✅     |
| API-AUTH-EMAIL-PASSWORD-AUTH-EMAIL-VERIFICATION-LIFECYCLE-REGRESSION | User completes change-email -> verify -> resend workflow                                                                                                                                                                                                  | ✅     |

### Implementation References

- API routes: `specs/api/paths/auth/change-email/post.json`, `specs/api/paths/auth/verify-email/get.json`, `specs/api/paths/auth/send-verification-email/post.json`
- Schema: `src/domain/models/app/auth/`

---

## Coverage Summary

| User Story                                                 | Title                            | Spec Count | Status   |
| ---------------------------------------------------------- | -------------------------------- | ---------- | -------- |
| US-AUTH-EMAIL-PASSWORD-AUTH-CREDENTIALS-IDENTITY-LIFECYCLE | Credentials & Identity Lifecycle | 25         | Complete |
| US-AUTH-EMAIL-PASSWORD-AUTH-EMAIL-VERIFICATION-LIFECYCLE   | Email Verification Lifecycle     | 25         | Complete |
| **Total**                                                  |                                  | **50**     |          |
