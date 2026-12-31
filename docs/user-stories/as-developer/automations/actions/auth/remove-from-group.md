# Action Type: Auth — Remove From Group

> **Feature Area**: Automations - Auth Action - Remove From Group
> **Schema**: `src/domain/models/app/automations/actions/auth/remove-from-group.ts`

## US-AUTOMATIONS-ACTIONS-AUTH-REMOVE-FROM-GROUP: Remove From Group Action

**As a** developer,
**I want to** take an account out of a group from an automation,
**so that** access granted through a group ends when the data that justified it changes — an off-boarding, a role that ended, a field cleared.

### Overview

The `removeFromGroup` operator is the inverse of `addToGroup`: same props (`userId`, `group`), same validation of the group name, same output `{ userId, group, changed }`, same audit action. Removing an account that is not a member succeeds and changes nothing. The account loses what the group granted on its next request, without signing out. A code step calls it as `context.actions.auth.removeFromGroup({ userId, group })`.

### Configuration

```yaml
automations:
  - name: leave-facilitation
    trigger:
      type: webhook
      method: POST
    actions:
      - name: leave
        type: auth
        operator: removeFromGroup
        props:
          userId: '{{trigger.data.userId}}'
          group: facilitation
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                        | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTO-AUTH-REMOVEFROMGROUP-001        | `removeFromGroup` takes the account out of the group, and what the group may read closes to it on its next request                               | ✅     |
| APP-AUTO-AUTH-REMOVEFROMGROUP-002        | Removing an account that is not a member succeeds, reports `changed: false`, leaves the other members untouched and records nothing              | ✅     |
| APP-AUTO-AUTH-REMOVEFROMGROUP-003        | A code step removes an account from a group through `context.actions.auth.removeFromGroup`, and the removal is recorded as `user.groups.changed` | ✅     |
| APP-AUTO-AUTH-REMOVEFROMGROUP-REGRESSION | An automation withdraws a group membership from a step and from code, and a removal of a non-member changes nothing                              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/auth/remove-from-group.ts`
- **E2E Spec**: `specs/automations/actions/auth/remove-from-group.spec.ts`
