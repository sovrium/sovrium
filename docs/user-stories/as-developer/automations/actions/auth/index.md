# Action Type: Auth

> **Feature Area**: Automations - Auth Action
> **Schema**: `src/domain/models/app/automations/actions/auth/index.ts`

## Overview

The auth action provides programmatic access to user management operations within automations. It supports thirteen operators: `createUser` for provisioning new accounts, `inviteUser` for inviting a person by email to activate their own account, `assignRole` for updating user permissions, `banUser` for disabling accounts, `unbanUser` for re-enabling accounts, `addToGroup` / `removeFromGroup` for managing membership of the groups declared in `auth.groups`, and `registerOAuthClient` / `rotateOAuthClientSecret` / `deleteOAuthClient` for managing the sign-in clients other apps use to sign in with this one, and `grantAccess` / `revokeAccess` / `listGrantees` for managing who can see the records of the scope tables. These actions interact with the application's authentication system (Better Auth).

## Operators

| Operator                  | Description                                         | User Story                                   |
| ------------------------- | --------------------------------------------------- | -------------------------------------------- |
| `createUser`              | Provision a new user account                        | [create-user.md](create-user.md)             |
| `inviteUser`              | Invite a person by email to activate an account     | [invite-user.md](invite-user.md)             |
| `assignRole`              | Update a user's role/permissions                    | [assign-role.md](assign-role.md)             |
| `banUser`                 | Disable a user account                              | [ban-user.md](ban-user.md)                   |
| `unbanUser`               | Re-enable a disabled user account                   | [unban-user.md](unban-user.md)               |
| `addToGroup`              | Add an account to a declared group                  | [add-to-group.md](add-to-group.md)           |
| `removeFromGroup`         | Remove an account from a group                      | [remove-from-group.md](remove-from-group.md) |
| `registerOAuthClient`     | Register a sign-in client for another app           | [oauth-client.md](oauth-client.md)           |
| `rotateOAuthClientSecret` | Replace a sign-in client's secret                   | [oauth-client.md](oauth-client.md)           |
| `deleteOAuthClient`       | Delete a sign-in client                             | [oauth-client.md](oauth-client.md)           |
| `grantAccess`             | Give an account a record of a scope table           | [access-grants.md](access-grants.md)         |
| `revokeAccess`            | Take a record of a scope table away from an account | [access-grants.md](access-grants.md)         |
| `listGrantees`            | List the accounts granted one record                | [access-grants.md](access-grants.md)         |

## Cross-Cutting Acceptance Criteria

| Spec ID                        | Criterion                                                              | Status |
| ------------------------------ | ---------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-AUTH-001 | Auth action supports createUser/assignRole/banUser/unbanUser operators | [ ]    |

## Implementation References

- **Schema**: `src/domain/models/app/automations/actions/auth/` (create-user, invite-user, assign-role, ban-user, unban-user, add-to-group, remove-from-group, register-oauth-client, rotate-oauth-client-secret, delete-oauth-client, grant-access, revoke-access, list-grantees)
- **Index**: `src/domain/models/app/automations/actions/auth/index.ts`
