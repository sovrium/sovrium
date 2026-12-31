# Action Type: Auth — Ban User

> **Feature Area**: Automations - Auth Action - Ban User
> **Schema**: `src/domain/models/app/automations/actions/auth/ban-user.ts`

## US-AUTOMATIONS-ACTIONS-AUTH-BAN-USER: Ban User Action

**As a** developer,
**I want to** configure an auth banUser action,
**so that** automations can disable user accounts programmatically.

### Overview

The `banUser` operator disables a user account in the authentication system. It requires a `userId` and supports an optional `reason` field for audit purposes. Banned users cannot sign in until unbanned.

### Configuration

```yaml
automations:
  - name: ban-abusive-user
    trigger:
      type: manual
    actions:
      - name: banUser
        type: auth
        operator: banUser
        props:
          userId: '{{trigger.data.userId}}'
          reason: '{{trigger.data.reason}}'
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                           | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTO-AUTH-BANUSER-001          | banUser action disables the user account when given a valid userId                                                                                                                                                                  | ✅     |
| APP-AUTO-AUTH-BANUSER-002          | Banned user cannot sign in until unbanned                                                                                                                                                                                           | ✅     |
| APP-AUTO-AUTH-BANUSER-003          | Optional reason field is stored for audit purposes                                                                                                                                                                                  | ✅     |
| APP-AUTO-AUTH-BANUSER-004          | banUser action fails and writes nothing when it would ban the last admin able to sign in; banning one admin of two still succeeds                                                                                                   | ✅     |
| APP-AUTO-AUTH-BANUSER-REGRESSION-2 | An automation cannot ban the last remaining admin                                                                                                                                                                                   | ✅     |
| APP-AUTO-AUTH-BANUSER-005          | banUser action records the ban in the admin audit log as `user.banned`, attributed to the automation by name and without the reason                                                                                                 | ✅     |
| APP-AUTO-AUTH-BANUSER-006          | A run someone started by hand answers an account that does not exist with `Resource not found`, never with the id it was given; a run nobody started keeps naming the id                                                            | ✅     |
| APP-AUTO-AUTH-BANUSER-REGRESSION-3 | A ban an automation makes is on the audit trail                                                                                                                                                                                     | ⏳     |
| APP-AUTO-AUTH-BANUSER-007          | A ban an automation makes, through the auth action or from a code step, ends every session the account already holds, as an administrator's ban does: a browser signed in before the ban reads nothing (`401`) and holds no session | ✅     |

### Sessions

A ban signs the account out everywhere, whichever road made it (DEC-1631): an administrator's ban, the auth action and a code step's `context.actions.auth.banUser` share one ban routine. The last-administrator rail (`src/application/use-cases/auth/last-admin-rail.ts`) is asked first, so a refused ban ends no session. The account's realtime connections close too.

### Audit Trail

A ban made by this action is recorded in the admin audit log exactly as one made
through `POST /api/auth/admin/ban-user` (see US-USER-MGMT-ADMIN-USER-MANAGEMENT-012):
action `user.banned`, the account named by its id, `metadata.expiresAt` `null`
(the action sets no end). The actor is the automation — `{ id: null, type:
'automation' }` with the automation's name in `metadata.automation` — because the
actor column only ever holds an account id. The `reason` stays on the account row
and is not copied into the entry. A refused ban records nothing.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/auth/ban-user.ts`
