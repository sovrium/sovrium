# Password Recovery

> **Feature Area**: Authentication
> **Schema**: `src/domain/models/app/auth/`
> **API Routes**: `POST /api/auth/change-password`, `POST /api/auth/request-password-reset`, `POST /api/auth/reset-password`

---

## US-AUTH-PASSWORD-RECOVERY: Password Recovery (Change, Request Reset, Reset)

**As a** developer,
**I want to** allow users to change their password while authenticated, request a password reset email, and complete the reset with a token,
**so that** users can maintain account security and recover access to their accounts.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
      minPasswordLength: 8
  emailTemplates:
    resetPassword:
      subject: 'Reset your TestApp password'
      text: 'Hi $name, click here to reset your password: $url'
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                    | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-CHANGE-PASSWORD-001          | Password is updated successfully with 200 OK                                                                                                                                                                 | ✅     |
| API-AUTH-CHANGE-PASSWORD-002          | New token is issued and other sessions are revoked                                                                                                                                                           | ✅     |
| API-AUTH-CHANGE-PASSWORD-003          | Returns 400 without newPassword                                                                                                                                                                              | ✅     |
| API-AUTH-CHANGE-PASSWORD-004          | Returns 400 without currentPassword                                                                                                                                                                          | ✅     |
| API-AUTH-CHANGE-PASSWORD-005          | Returns 400 when new password is too short                                                                                                                                                                   | ✅     |
| API-AUTH-CHANGE-PASSWORD-006          | Returns 401 without authentication                                                                                                                                                                           | ✅     |
| API-AUTH-CHANGE-PASSWORD-007          | Returns 401 with wrong current password                                                                                                                                                                      | ✅     |
| API-AUTH-CHANGE-PASSWORD-008          | Handles same password attempt appropriately                                                                                                                                                                  | ✅     |
| API-AUTH-CHANGE-PASSWORD-009          | A change holding a name the route does not know is refused with `400` naming it, keeping the password and every session, and `revokeOtherSessions` signs the other devices out                               | ✅     |
| API-AUTH-REQUEST-PASSWORD-RESET-001   | Reset email is sent with custom template                                                                                                                                                                     | ✅     |
| API-AUTH-REQUEST-PASSWORD-RESET-002   | Returns 200 OK even for non-existent email (security)                                                                                                                                                        | ✅     |
| API-AUTH-REQUEST-PASSWORD-RESET-003   | Returns 400 without email                                                                                                                                                                                    | ✅     |
| API-AUTH-REQUEST-PASSWORD-RESET-004   | Returns 400 with invalid email format                                                                                                                                                                        | ✅     |
| API-AUTH-REQUEST-PASSWORD-RESET-005   | Email matching is case-insensitive                                                                                                                                                                           | ✅     |
| API-AUTH-REQUEST-PASSWORD-RESET-006   | Old reset token is invalidated on new request                                                                                                                                                                | ✅     |
| API-AUTH-REQUEST-PASSWORD-RESET-007   | RedirectTo URL is included in reset email                                                                                                                                                                    | ✅     |
| API-AUTH-RESET-PASSWORD-001           | Returns 200 OK and updates the password when a valid reset token is submitted                                                                                                                                | ✅     |
| API-AUTH-RESET-PASSWORD-002           | Returns 400 without newPassword                                                                                                                                                                              | ✅     |
| API-AUTH-RESET-PASSWORD-003           | Returns 400 when new password is too short                                                                                                                                                                   | ✅     |
| API-AUTH-RESET-PASSWORD-004           | Returns 401 with invalid token                                                                                                                                                                               | ✅     |
| API-AUTH-RESET-PASSWORD-005           | Returns 401 with expired token                                                                                                                                                                               | ✅     |
| API-AUTH-RESET-PASSWORD-006           | Returns 401 with already used token                                                                                                                                                                          | ✅     |
| API-AUTH-RESET-PASSWORD-007           | Returns 400 without token                                                                                                                                                                                    | ✅     |
| API-AUTH-RESET-PASSWORD-008           | Resetting the password through a reset link ends every session the account held, on every device, and the new password signs it in again                                                                     | ✅     |
| API-AUTH-RESET-PASSWORD-009           | Resetting the password, by any reset way that completes, also revokes every API key of the account: a key that worked before the reset is refused with 401 after it and no key of the account remains stored | ✅     |
| API-AUTH-RESET-PASSWORD-010           | A mailed reset token is not stored as it was sent: no stored verification row holds it, and the link still resets the password                                                                               | ✅     |
| API-AUTH-PASSWORD-RECOVERY-REGRESSION | User completes the full password recovery workflow end-to-end                                                                                                                                                | ✅     |

### What a password change may hold

`currentPassword`, `newPassword` and `revokeOtherSessions`. Any other name answers `400` naming it, and neither the password nor a session changes. A page's form on this route therefore declares those fields and no others.

### Implementation References

---

## Regression Tests

| Spec ID                                 | Workflow                                                                                     | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| `API-AUTH-PASSWORD-RECOVERY-REGRESSION` | User completes the full password recovery workflow (change-password + request-reset + reset) | `[x]`  |

---

## Coverage Summary

| User Story                | Title             | Spec Count            | Status   |
| ------------------------- | ----------------- | --------------------- | -------- |
| US-AUTH-PASSWORD-RECOVERY | Password Recovery | 26 + 1 regression     | Complete |
| **Total**                 |                   | **26 + 1 regression** |          |
