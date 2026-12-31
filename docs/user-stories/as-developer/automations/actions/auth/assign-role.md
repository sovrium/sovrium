# Action Type: Auth — Assign Role

> **Feature Area**: Automations - Auth Action - Assign Role
> **Schema**: `src/domain/models/app/automations/actions/auth/assign-role.ts`

## US-AUTOMATIONS-ACTIONS-AUTH-ASSIGN-ROLE: Assign Role Action

**As a** developer,
**I want to** configure an auth assignRole action,
**so that** automations can update user permissions by assigning roles programmatically.

### Overview

The `assignRole` operator updates a user's role in the authentication system. It requires a `userId` and a `role` value (e.g., `member`, `admin`). This is commonly used in onboarding workflows after account creation.

### Configuration

```yaml
automations:
  - name: onboard-employee
    trigger:
      type: webhook
    actions:
      - name: createAccount
        type: auth
        operator: createUser
        props:
          email: '{{trigger.data.email}}'
          name: '{{trigger.data.name}}'
          password: '{{trigger.data.tempPassword}}'

      - name: setRole
        type: auth
        operator: assignRole
        props:
          userId: '{{createAccount.userId}}'
          role: member
```

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                               | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTO-AUTH-ASSIGNROLE-001          | assignRole action updates user role in auth system when given valid userId and role                                                                                                                     | ✅     |
| APP-AUTO-AUTH-ASSIGNROLE-002          | assignRole action fails with descriptive error when userId is invalid                                                                                                                                   | ✅     |
| APP-AUTO-AUTH-ASSIGNROLE-003          | assignRole action fails with descriptive error when role is not a valid role name                                                                                                                       | ✅     |
| APP-AUTO-AUTH-ASSIGNROLE-004          | assignRole action fails and writes nothing when it would demote the last remaining admin; demoting one admin of two still succeeds                                                                      | ✅     |
| APP-AUTO-AUTH-ASSIGNROLE-REGRESSION-2 | An automation cannot remove the last remaining admin                                                                                                                                                    | ✅     |
| APP-AUTO-AUTH-ASSIGNROLE-005          | A role an assignRole action changes is recorded in the audit log as `user.role.changed`, attributed to the automation by name, with the previous and the new role; a refused assignment records nothing | ✅     |
| APP-AUTO-AUTH-ASSIGNROLE-REGRESSION-3 | A role an automation changes is on the audit trail                                                                                                                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/auth/assign-role.ts`
