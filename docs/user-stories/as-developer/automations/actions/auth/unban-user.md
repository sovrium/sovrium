# Action Type: Auth — Unban User

> **Feature Area**: Automations - Auth Action - Unban User
> **Schema**: `src/domain/models/app/automations/actions/auth/unban-user.ts`

## US-AUTOMATIONS-ACTIONS-AUTH-UNBAN-USER: Unban User Action

**As a** developer,
**I want to** configure an auth unbanUser action,
**so that** automations can re-enable previously disabled user accounts programmatically.

### Overview

The `unbanUser` operator re-enables a previously banned user account in the authentication system. It requires a `userId`. Once unbanned, the user can sign in again.

### Configuration

```yaml
automations:
  - name: reinstate-user
    trigger:
      type: manual
    actions:
      - name: unbanUser
        type: auth
        operator: unbanUser
        props:
          userId: '{{trigger.data.userId}}'
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                             | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTO-AUTH-UNBANUSER-001          | unbanUser action re-enables a previously banned user account                                                                                                                          | ✅     |
| APP-AUTO-AUTH-UNBANUSER-002          | Unbanned user can sign in again                                                                                                                                                       | ✅     |
| APP-AUTO-AUTH-UNBANUSER-003          | unbanUser fails with descriptive error when userId is invalid                                                                                                                         | ✅     |
| APP-AUTO-AUTH-UNBANUSER-004          | unbanUser action records a lifted ban in the admin audit log as `user.unbanned`, attributed to the automation by name; lifting a ban on an account that is not banned records nothing | ✅     |
| APP-AUTO-AUTH-UNBANUSER-REGRESSION-2 | A ban an automation lifts is on the audit trail                                                                                                                                       | ⏳     |

### Audit Trail

A ban this action lifts is recorded in the admin audit log as `user.unbanned`,
exactly as one lifted through `POST /api/auth/admin/unban-user` (see
US-USER-MGMT-ADMIN-USER-MANAGEMENT-012), with the automation as actor and its name
in `metadata.automation`. Running it for an account that is not banned changes
nothing and records nothing.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/auth/unban-user.ts`
