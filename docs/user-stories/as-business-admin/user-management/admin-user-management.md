# Admin User Management

> **Feature Area**: Authentication (Admin)
> **Schema**: `src/domain/models/app/auth/`
> **API Routes**: `POST /api/auth/admin/create-user`, `GET /api/auth/admin/list-users`, `GET /api/auth/admin/get-user/:id`, `POST /api/auth/admin/set-role`, `POST /api/auth/admin/set-user-password`, `GET /api/auth/admin/list-user-sessions`, `POST /api/auth/admin/revoke-user-session`, `POST /api/auth/admin/impersonate-user`, `POST /api/auth/admin/stop-impersonating`, `POST /api/auth/admin/ban-user`, `POST /api/auth/admin/unban-user`

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-001: Create User

**As a** business admin,
**I want to** create user accounts,
**so that** I can onboard users without requiring self-registration.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
      minPasswordLength: 12 # optional; an administrator's account creation honours it
  defaultRole: 'member'
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                            | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-AUTH-ADMIN-CREATE-USER-001        | Admin can create a user with email, name and password; returns 200 with the user data                                                                                                                                                | ✅     |
| API-AUTH-ADMIN-CREATE-USER-002        | Returns 200 but a top-level `emailVerified` parameter is ignored                                                                                                                                                                     | ✅     |
| API-AUTH-ADMIN-CREATE-USER-003        | Returns 400 when required fields are missing                                                                                                                                                                                         | ✅     |
| API-AUTH-ADMIN-CREATE-USER-004        | Returns 400 for an invalid email format                                                                                                                                                                                              | ✅     |
| API-AUTH-ADMIN-CREATE-USER-005        | Returns 400 for a password shorter than the default minimum length of 8 characters when the app configures none                                                                                                                      | ✅     |
| API-AUTH-ADMIN-CREATE-USER-006        | Returns 401 when not authenticated                                                                                                                                                                                                   | ✅     |
| API-AUTH-ADMIN-CREATE-USER-007        | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration)                                                                                                                                                              | ✅     |
| API-AUTH-ADMIN-CREATE-USER-008        | Returns 400 for a duplicate email (Better Auth maps the unique-constraint violation to 400, not 409/422)                                                                                                                             | ✅     |
| API-AUTH-ADMIN-CREATE-USER-009        | Returns 200 and stores the name with its markup stripped (plain text only)                                                                                                                                                           | ✅     |
| API-AUTH-ADMIN-CREATE-USER-010        | Returns 200 with a Unicode name preserved                                                                                                                                                                                            | ✅     |
| API-AUTH-ADMIN-CREATE-USER-011        | Returns 200 and honours `emailVerified` when nested under `data`                                                                                                                                                                     | ✅     |
| API-AUTH-ADMIN-CREATE-USER-012        | An account's id is minted by the engine: an id supplied in the `data` of an administrator's account creation is refused with 400 and no account is created                                                                           | ✅     |
| API-AUTH-ADMIN-CREATE-USER-013        | No account is ever created with an id the engine reserves for its own actor or for a signed-out visitor                                                                                                                              | ✅     |
| API-AUTH-ADMIN-CREATE-USER-014        | At start, a stored account holding an id the engine reserves is named by its id in one warning line, its address never printed, and the server still starts                                                                          | ✅     |
| API-AUTH-ADMIN-CREATE-USER-015        | An administrator creating an account is held to the app's own `minPasswordLength`: a shorter password is refused with 400 and a message naming the minimum, no account is created, and a password of exactly that length is accepted | ✅     |
| API-AUTH-ADMIN-CREATE-USER-016        | A creation holding a name the route does not know, beside the account or under `data`, is refused with `400` naming it and no account is made, while the role she gives and the names the sign-in library takes work                 | ✅     |
| API-AUTH-ADMIN-CREATE-USER-REGRESSION | Admin creates new user account                                                                                                                                                                                                       | ✅     |

### What a creation may hold

`email`, `password`, `name`, `role` and `data`. Under `data`, the fields an account has: `role`, `emailVerified`, `image`, and those the app gives its accounts. The role counts in either place. `emailVerified` beside `data` is taken and has no effect, as the sign-in library has it. Any other name answers `400` naming it, and no account is made. A caller who is not an administrator is answered `404` first.

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-002: List Users

**As a** business admin,
**I want to** list all users,
**so that** I can view and manage the user base.

### Acceptance Criteria

| Spec ID                              | Criterion                                                               | Status |
| ------------------------------------ | ----------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-LIST-USERS-001        | Returns 200 with a paginated user list                                  | ✅     |
| API-AUTH-ADMIN-LIST-USERS-002        | Returns 200 with paginated results honouring limit/offset               | ✅     |
| API-AUTH-ADMIN-LIST-USERS-003        | Returns 200 with users sorted correctly                                 | ✅     |
| API-AUTH-ADMIN-LIST-USERS-004        | Returns 401 when not authenticated                                      | ✅     |
| API-AUTH-ADMIN-LIST-USERS-005        | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration) | ✅     |
| API-AUTH-ADMIN-LIST-USERS-006        | Excludes the password field from the response                           | ✅     |
| API-AUTH-ADMIN-LIST-USERS-007        | Returns 200 with an empty list when there are no other users            | ✅     |
| API-AUTH-ADMIN-LIST-USERS-REGRESSION | Admin views paginated user list                                         | ✅     |

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-003: Get User Details

**As a** business admin,
**I want to** view detailed user information,
**so that** I can manage individual user accounts.

### Acceptance Criteria

| Spec ID                            | Criterion                                                               | Status |
| ---------------------------------- | ----------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-GET-USER-001        | Returns 200 with the user's details                                     | ✅     |
| API-AUTH-ADMIN-GET-USER-002        | Returns 400 when the `userId` parameter is missing                      | ✅     |
| API-AUTH-ADMIN-GET-USER-003        | Returns 401 when not authenticated                                      | ✅     |
| API-AUTH-ADMIN-GET-USER-004        | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration) | ✅     |
| API-AUTH-ADMIN-GET-USER-005        | Returns 404 for a non-existent user                                     | ✅     |
| API-AUTH-ADMIN-GET-USER-006        | Returns 200 with the password field excluded                            | ✅     |
| API-AUTH-ADMIN-GET-USER-REGRESSION | Admin views user details                                                | ✅     |

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-004: Set User Role

**As a** business admin,
**I want to** change user roles,
**so that** I can manage user permissions and access levels.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                   | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-SET-ROLE-001          | Returns 200 with the updated user data                                                                                                                                                                                      | ✅     |
| API-AUTH-ADMIN-SET-ROLE-002          | Returns 404 for a non-admin caller even when required fields are missing: the admin gate runs before parameter validation (S1 anti-enumeration)                                                                             | ✅     |
| API-AUTH-ADMIN-SET-ROLE-003          | Returns 400 for a role the app does not declare                                                                                                                                                                             | ✅     |
| API-AUTH-ADMIN-SET-ROLE-004          | Returns 401 when not authenticated                                                                                                                                                                                          | ✅     |
| API-AUTH-ADMIN-SET-ROLE-005          | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration)                                                                                                                                                     | ✅     |
| API-AUTH-ADMIN-SET-ROLE-006          | Returns 404 for a non-existent user (S1 anti-enumeration)                                                                                                                                                                   | ✅     |
| API-AUTH-ADMIN-SET-ROLE-007          | Returns 200 and the target user gains admin privileges                                                                                                                                                                      | ✅     |
| API-AUTH-ADMIN-SET-ROLE-008          | Returns 200 when setting the same role again (idempotent)                                                                                                                                                                   | ✅     |
| API-AUTH-ADMIN-SET-ROLE-009          | Returns 200 for a role declared in auth.roles                                                                                                                                                                               | ✅     |
| API-AUTH-ADMIN-SET-ROLE-010          | Returns 200 for the admin-tier role names                                                                                                                                                                                   | ✅     |
| API-AUTH-ADMIN-SET-ROLE-011          | Returns 409 when demoting the last remaining admin                                                                                                                                                                          | ✅     |
| API-AUTH-ADMIN-SET-ROLE-012          | Returns 200 when demoting an admin while another admin remains                                                                                                                                                              | ✅     |
| API-AUTH-ADMIN-SET-ROLE-013          | Returns 409 when the only other admin is banned                                                                                                                                                                             | ✅     |
| API-AUTH-ADMIN-SET-ROLE-014          | Returns 409 when demoting the last admin on SQLite                                                                                                                                                                          | ✅     |
| API-AUTH-ADMIN-SET-ROLE-REGRESSION   | Admin changes user role                                                                                                                                                                                                     | ✅     |
| API-AUTH-ADMIN-SET-ROLE-015          | `PATCH /api/auth/admin/users/:id` refuses a role the app does not declare with a 400 naming the `role` field, and writes nothing                                                                                            | ✅     |
| API-AUTH-ADMIN-SET-ROLE-016          | `PATCH /api/auth/admin/users/:id` refuses a comma-separated role list when any segment is undeclared, and writes nothing                                                                                                    | ✅     |
| API-AUTH-ADMIN-SET-ROLE-017          | `PATCH /api/auth/admin/users/:id` refuses with 409 when the last remaining admin demotes itself, and the admin keeps its role                                                                                               | ✅     |
| API-AUTH-ADMIN-SET-ROLE-018          | `PATCH /api/auth/admin/users/:id` returns 404 to an admin-tier operator who is not an admin, even when it writes `admin` onto itself                                                                                        | ✅     |
| API-AUTH-ADMIN-SET-ROLE-REGRESSION-2 | The user update route holds the same role vocabulary and last-admin rail as set-role                                                                                                                                        | ✅     |
| API-AUTH-ADMIN-SET-ROLE-019          | A role changed through `POST /api/auth/admin/set-role` is recorded in the audit log as `user.role.changed`, naming the admin, the account, the previous role and the new one; an unchanged or refused write records nothing | ✅     |
| API-AUTH-ADMIN-SET-ROLE-020          | The role change is recorded when `POST /api/auth/admin/update-user` writes a new role; an update that leaves the role alone records nothing                                                                                 | ✅     |
| API-AUTH-ADMIN-SET-ROLE-021          | The role change is recorded when the user update route `PATCH /api/auth/admin/users/:id` writes a new role                                                                                                                  | ✅     |
| API-AUTH-ADMIN-SET-ROLE-022          | A role-change entry names the edited account by its id alone, never its email address or name, and stays in the audit log after that account is erased                                                                      | ✅     |
| API-AUTH-ADMIN-SET-ROLE-023          | `PATCH /api/auth/admin/users/:id` answers 404 for an id that matches no account, and writes and records nothing                                                                                                             | ✅     |
| API-AUTH-ADMIN-SET-ROLE-024          | An app whose top role is custom can change a role through the user update route `PATCH /api/auth/admin/users/:id`, as it can through set-role                                                                               | ✅     |
| API-AUTH-ADMIN-SET-ROLE-025          | Set-role and update-user refuse a padded or listed role (`" admin"`, `"admin,"`, `"member,admin"`) for the last admin with 400, and the admin keeps `admin`                                                                 | ✅     |
| API-AUTH-ADMIN-SET-ROLE-026          | `PATCH /api/auth/admin/users/:id` refuses the same padded or listed roles for the last admin with 400 naming the `role` field, and the admin keeps `admin`                                                                  | ✅     |
| API-AUTH-ADMIN-SET-ROLE-027          | Two demotions sent at the same moment to the last two admins never leave the app without an admin, every answer matches what was written, and a caller demoted by the other request is refused with 404, never 403          | ✅     |
| API-AUTH-ADMIN-SET-ROLE-028          | An `update-user` holding a name the route does not know, under `data` or beside it, is refused with `400` naming it and the account keeps its role and its name, while `data.role` still lowers it                          | ✅     |
| API-AUTH-ADMIN-SET-ROLE-REGRESSION-3 | Every role change is on the audit trail, the user update route behaves as set-role, and the last admin survives                                                                                                             | ✅     |

### Role Vocabulary

The `role` value is validated at the write boundary against a closed set: the
three built-in roles (`admin`, `member`, `viewer`), the runtime-provisioned
admin-tier names (`operator`, `admin-editor`, `admin-viewer`), and any name
declared in `auth.roles[]`. Anything else is a 400 whose message lists the valid
roles — the caller is an already-verified admin, so nothing is disclosed that
`/admin/list-users` does not already show. The same predicate backs the
`auth/assignRole` and `auth/createUser` automation actions, so the HTTP API and
the automation engine cannot disagree.

### What an update may hold

`POST /api/auth/admin/update-user` takes `userId` and `data`, and `data` takes the fields an account has. A role beside `data`, or under a name the account has no field for, answers `400` naming it, and nothing of the update is made.

### Last-Admin Lockout

A role mutation that would leave the app with no admin able to sign in is
refused with 409. Banned admins do not count: they keep `role='admin'` but
cannot authenticate. The count is taken twice, before the write and after it, so
the rule holds for two demotions landing at the same moment: the one that finds
no admin left behind it puts the role back and answers 409.

### Audit Trail

Changing a role and impersonating an account are the two acts that change what
a person can do or who an admin appears to be, so each leaves an entry in the
admin audit log (`GET /api/admin/audit-log`): `user.role.changed` (with the
previous and the new role), `user.impersonation.started` and
`user.impersonation.stopped`. The actor is the admin — or, for an automation, the
automation, named in the entry — and the edited account is named by its id only.
Refused, compensated and unchanged writes record nothing. The entries survive the
edited account's erasure: they record what an admin did, and the id they keep no
longer resolves to anyone.

### Implementation References

- `src/domain/models/app/auth/roles/index.ts` — `ADMIN_TIER_ROLE_NAMES`, `assignableRoleNames`, `isAssignableRole`
- `src/infrastructure/auth/better-auth/admin-role-guards.ts` — `validateAssignableRole` (400), `guardLastAdmin` (409)
- `src/presentation/api/auth/routes.ts` — `PATCH /api/auth/admin/users/:id`, kept as an alias that hands the write to set-role (DEC-234, DEC-236)
- `src/domain/models/api/admin/audit-log/action-catalog.ts` — `user.role.changed`, `user.impersonation.started`, `user.impersonation.stopped` (DEC-236)
- `src/application/ports/repositories/auth/auth-repository.ts` — `countActiveAdmins`

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-005: Set User Password

**As a** business admin,
**I want to** reset user passwords,
**so that** I can help users who are locked out of their accounts.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                  | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-SET-USER-PASSWORD-001          | Returns 200 and updates the user's password                                                                                                                                | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-002          | Returns 200 and revokes all of the user's sessions                                                                                                                         | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-003          | Returns 400 when required fields are missing                                                                                                                               | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-004          | Returns 400 for a password that is too short                                                                                                                               | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-005          | Returns 401 when not authenticated                                                                                                                                         | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-006          | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration)                                                                                                    | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-007          | Returns 404 for a non-existent user (S1 anti-enumeration)                                                                                                                  | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-REGRESSION   | Admin resets user password                                                                                                                                                 | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-008          | A refused set-password (a password too short or too long) leaves every one of the target's sessions alive and the old password working                                     | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-009          | A password an admin set is recorded in the audit log as `user.password.set`, naming the admin and the account by its id, never the password; a refused set records nothing | ✅     |
| API-AUTH-ADMIN-SET-USER-PASSWORD-REGRESSION-2 | A refused set-password changes nothing, and one that stands is on the audit trail                                                                                          | ⏳     |

### Audit Trail

Setting somebody's password is a privileged act on their account, so a set that
stood leaves one `user.password.set` entry in the admin audit log
(`GET /api/admin/audit-log`), with the admin as actor and the account named by
its id alone. Nothing about the password is written — not the password, not a
hash, not its length. A refused request records nothing, and — like a successful
one would not — it does not end the account's sessions either: only a password
that was really replaced makes the old sessions untrustworthy.

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-006: List User Sessions

**As a** business admin,
**I want to** view a user's active sessions,
**so that** I can monitor and manage user access.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                               | Status |
| -------------------------------------------- | ----------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-001        | Returns 200 with all active sessions for the specified user             | ✅     |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-002        | Returns 400 when the `userId` parameter is missing                      | ✅     |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-003        | Returns 401 when not authenticated                                      | ✅     |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-004        | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration) | ✅     |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-005        | Returns 404 for a non-existent user                                     | ✅     |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-006        | Returns 200 with an empty sessions array when the user has none         | ✅     |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-007        | Returns 200 listing only active (non-expired) sessions                  | ✅     |
| API-AUTH-ADMIN-LIST-USER-SESSIONS-REGRESSION | Admin views user sessions                                               | ✅     |

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-007: Revoke User Session

**As a** business admin,
**I want to** revoke specific user sessions,
**so that** I can force logout from suspicious or compromised sessions.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                               | Status |
| --------------------------------------------- | ----------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-001        | Returns 200 and revokes the session                                     | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-002        | Returns 400 when required fields are missing                            | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-003        | Returns 401 when not authenticated                                      | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-004        | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration) | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-005        | Returns 200 for a non-existent user (idempotent)                        | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-006        | Returns 200 for a non-existent session (idempotent)                     | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-007        | Returns 200 for a session belonging to a different user (idempotent)    | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-008        | Returns 200 for an already-revoked session (idempotent)                 | ✅     |
| API-AUTH-ADMIN-REVOKE-USER-SESSION-REGRESSION | Admin revokes user session                                              | ✅     |

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-008: Impersonate User

**As a** business admin,
**I want to** impersonate users,
**so that** I can troubleshoot issues by seeing the application as that user.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
# Note: Impersonation settings (e.g., allowImpersonatingAdmins) are
# configured at the Better Auth server level, not in the AppSchema.
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                         | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-IMPERSONATE-USER-001          | Returns 200 with an impersonation session                                                                                                                         | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-002          | Returns 400 when `userId` is missing                                                                                                                              | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-003          | Returns 401 when not authenticated                                                                                                                                | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-004          | Returns 404 for an authenticated non-admin caller (S1 anti-enumeration)                                                                                           | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-005          | Returns 403 for a banned target user                                                                                                                              | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-006          | Returns 404 for a non-existent target user                                                                                                                        | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-007          | Returns 403 for an admin-tier target user                                                                                                                         | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-REGRESSION   | Admin completes impersonation workflow                                                                                                                            | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-008          | Starting an impersonation is recorded in the audit log as `user.impersonation.started`, naming the admin and the account; a refused impersonation records nothing | ✅     |
| API-AUTH-ADMIN-IMPERSONATE-USER-REGRESSION-2 | Starting an impersonation leaves a durable entry naming the admin and the account                                                                                 | ✅     |

### Admin-Tier Targets Cannot Be Impersonated

Better Auth refuses to impersonate a target holding one of its configured
`adminRoles`, which Sovrium pins to `['admin']` — widening it throws at plugin
construction, and supplying a `roles` map would replace the whole default
permission set. Sovrium refuses
every other privileged target (`operator`, `admin-editor`, `admin-viewer`, an
app's resolved top custom role)
with the same 403 and the same message Better Auth uses, so
the two paths are indistinguishable to a client. Impersonation is always enabled
when `auth` is configured; there is no toggle.

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-009: Stop Impersonating

**As a** business admin,
**I want to** end impersonation sessions,
**so that** I can return to my own account.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                          | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-STOP-IMPERSONATING-001          | Returns 200 when stopping impersonation                                                                                                                                                            | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-002          | Restores the original admin session                                                                                                                                                                | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-003          | Terminates the impersonation session                                                                                                                                                               | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-004          | Returns 400 when the caller is not currently impersonating                                                                                                                                         | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-005          | Returns 401 when not authenticated                                                                                                                                                                 | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-REGRESSION   | Admin stops impersonating user                                                                                                                                                                     | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-006          | Stopping an impersonation is recorded as `user.impersonation.stopped`, attributed to the admin who was acting rather than to the impersonated account; a stop with nothing to stop records nothing | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-007          | Both impersonation entries stay in the audit log after the impersonated account is erased, naming it by its id alone                                                                               | ✅     |
| API-AUTH-ADMIN-STOP-IMPERSONATING-REGRESSION-2 | The start and stop of an impersonation stay on the trail, even after the account is erased                                                                                                         | ✅     |

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-010: Default Role Configuration

**As a** business admin,
**I want to** have new users assigned a default role,
**so that** all users get appropriate permissions when created.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  defaultRole: 'member' # Default role assigned to new users
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                           | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-OPT-DEFAULT-ROLE-001          | New users are assigned configured default role                                                                                                                                      | ✅     |
| API-AUTH-ADMIN-OPT-DEFAULT-ROLE-002          | Falls back to the `member` role when `defaultRole` is not configured                                                                                                                | ✅     |
| API-AUTH-ADMIN-OPT-DEFAULT-ROLE-REGRESSION   | Admin default role configuration works                                                                                                                                              | ✅     |
| API-AUTH-ADMIN-OPT-DEFAULT-ROLE-003          | The app refuses to start when `defaultRole` names a role that is neither built in nor declared, even when `auth.roles` is absent; the admin-tier names are refused as a default too | ✅     |
| API-AUTH-ADMIN-OPT-DEFAULT-ROLE-REGRESSION-2 | An undeclared default role is refused at startup, and a built-in one is handed to every sign-up                                                                                     | ✅     |

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-011: Admin Plugin Disabled Behavior

**As a** business admin,
**I want to** have admin endpoints return 404 when the admin plugin is disabled,
**so that** unauthorized users cannot discover admin functionality.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
# Note: Admin features are always enabled when auth is configured.
# Disabling admin endpoints is handled at the server level.
```

### Acceptance Criteria

| Spec ID                          | Criterion                                            | Status |
| -------------------------------- | ---------------------------------------------------- | ------ |
| API-AUTH-ADMIN-PLUGIN-001        | List users endpoint returns 404 when plugin disabled | ✅     |
| API-AUTH-ADMIN-PLUGIN-002        | Get user endpoint returns 404 when plugin disabled   | ✅     |
| API-AUTH-ADMIN-PLUGIN-003        | Ban user endpoint returns 404 when plugin disabled   | ✅     |
| API-AUTH-ADMIN-PLUGIN-004        | Set role endpoint returns 404 when plugin disabled   | ✅     |
| API-AUTH-ADMIN-PLUGIN-REGRESSION | All admin endpoints hidden when disabled             | ✅     |

### Implementation References

---

## US-USER-MGMT-ADMIN-USER-MANAGEMENT-012: Ban and Unban a User

**As a** business admin,
**I want to** find every ban and every lifted ban on the audit trail,
**so that** I can tell afterwards who locked an account out, when, and until when.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                            | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ADMIN-BAN-USER-001        | A ban is recorded in the audit log as `user.banned`, naming the admin, the account by its id and when the ban ends — never its reason; a refused ban records nothing | ✅     |
| API-AUTH-ADMIN-BAN-USER-002        | A lifted ban is recorded as `user.unbanned`; lifting a ban on an account that is not banned records nothing                                                          | ✅     |
| API-AUTH-ADMIN-BAN-USER-REGRESSION | Every ban and lifted ban that stood is on the audit trail, and nothing else                                                                                          | ✅     |

### Audit Trail

Banning locks a person out of every device at once, so it is kept on the admin
audit log with the other privileged acts on an account (role changes,
impersonations, admin-set passwords). The ban itself is the authentication
engine's: `POST /api/auth/admin/ban-user` with `userId`, an optional
`banReason` and an optional `banExpiresIn` in seconds, and
`POST /api/auth/admin/unban-user` with `userId`.

- `user.banned` carries `metadata.expiresAt` — when the ban ends, or `null` for
  a ban without an end.
- The ban reason stays on the account row and is never copied into the entry: it is free text written about the person, and the
  entry outlives their erasure while the account row does not.
- The same entries are written when the `auth/banUser` and `auth/unbanUser`
  automation actions ban or lift a ban, attributed to the automation by name.
- Only an act that stood is recorded. A refused ban (an admin banning
  themselves, or a ban that would leave no admin able to sign in) records
  nothing, and neither does lifting a ban from an account that had none.

### Implementation References

- `src/domain/models/api/admin/audit-log/action-catalog.ts` — `user.banned`, `user.unbanned`, `user.password.set`
- `src/application/use-cases/auth/record-user-acts.ts` — the single place privileged acts on an account are recorded

---

## Regression Tests

| Spec ID                                         | Workflow                                                            | Status |
| ----------------------------------------------- | ------------------------------------------------------------------- | ------ |
| `API-AUTH-ADMIN-CREATE-USER-REGRESSION`         | Admin creates new user account                                      | `[x]`  |
| `API-AUTH-ADMIN-LIST-USERS-REGRESSION`          | Admin views paginated user list                                     | `[x]`  |
| `API-AUTH-ADMIN-GET-USER-REGRESSION`            | Admin views user details                                            | `[x]`  |
| `API-AUTH-ADMIN-SET-ROLE-REGRESSION`            | Admin changes user role                                             | `[x]`  |
| `API-AUTH-ADMIN-SET-ROLE-REGRESSION-2`          | Role vocabulary and last-admin rail on the user update route        | `[x]`  |
| `API-AUTH-ADMIN-OPT-DEFAULT-ROLE-REGRESSION-2`  | Undeclared default role refused at startup                          | `[x]`  |
| `API-AUTH-ADMIN-SET-USER-PASSWORD-REGRESSION`   | Admin resets user password                                          | `[x]`  |
| `API-AUTH-ADMIN-SET-USER-PASSWORD-REGRESSION-2` | A refused set-password changes nothing; one that stands is recorded | `[ ]`  |
| `API-AUTH-ADMIN-BAN-USER-REGRESSION`            | Bans and lifted bans that stood are on the audit trail              | `[x]`  |
| `API-AUTH-ADMIN-LIST-USER-SESSIONS-REGRESSION`  | Admin views user sessions                                           | `[x]`  |
| `API-AUTH-ADMIN-REVOKE-USER-SESSION-REGRESSION` | Admin revokes user session                                          | `[x]`  |
| `API-AUTH-ADMIN-IMPERSONATE-USER-REGRESSION`    | Admin completes impersonation workflow                              | `[x]`  |
| `API-AUTH-ADMIN-STOP-IMPERSONATING-REGRESSION`  | Admin stops impersonating user                                      | `[x]`  |

---

## Coverage Summary

| User Story        | Title               | Spec Count            | Status   |
| ----------------- | ------------------- | --------------------- | -------- |
| US-AUTH-ADMIN-001 | Create User         | 10                    | Complete |
| US-AUTH-ADMIN-002 | List Users          | 7                     | Complete |
| US-AUTH-ADMIN-003 | Get User Details    | 6                     | Complete |
| US-AUTH-ADMIN-004 | Set User Role       | 8                     | Complete |
| US-AUTH-ADMIN-005 | Set User Password   | 7                     | Complete |
| US-AUTH-ADMIN-006 | List User Sessions  | 7                     | Complete |
| US-AUTH-ADMIN-007 | Revoke User Session | 8                     | Complete |
| US-AUTH-ADMIN-008 | Impersonate User    | 6                     | Complete |
| US-AUTH-ADMIN-009 | Stop Impersonating  | 5                     | Complete |
| **Total**         |                     | **64 + 9 regression** |          |
