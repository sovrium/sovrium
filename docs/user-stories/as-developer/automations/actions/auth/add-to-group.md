# Action Type: Auth — Add To Group

> **Feature Area**: Automations - Auth Action - Add To Group
> **Schema**: `src/domain/models/app/automations/actions/auth/add-to-group.ts`

## US-AUTOMATIONS-ACTIONS-AUTH-ADD-TO-GROUP: Add To Group Action

**As a** developer,
**I want to** add an account to one of the groups my app declares from an automation,
**so that** membership can follow my data — a multi-select field, a webhook from another system — without anyone opening the console.

### Overview

The `addToGroup` operator adds an existing account to a group declared in `auth.groups`, named by the group's name. It is idempotent: adding a member again succeeds and changes nothing, so a workflow that mirrors a field into memberships can run on every change. A literal group name the configuration does not declare is refused by `sovrium validate`; a name arriving through a template is checked when the step runs, and an undeclared one fails the step. The step output is `{ userId, group, changed }`. A code step calls the same operator as `context.actions.auth.addToGroup({ userId, group })`. A change is recorded in the audit log as `user.groups.changed`, attributed to the automation; a step that changed nothing records nothing. A group's `maxMembers` holds: an add past the cap fails the step.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  groups:
    - name: facilitation
      description: Runs the workshops

automations:
  - name: join-facilitation
    trigger:
      type: webhook
      method: POST
    actions:
      - name: join
        type: auth
        operator: addToGroup
        props:
          userId: '{{trigger.data.userId}}'
          group: facilitation
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTO-AUTH-ADDTOGROUP-001        | `addToGroup` adds the account to a declared group, and what the group may read opens to it on its next request                                                           | ✅     |
| APP-AUTO-AUTH-ADDTOGROUP-002        | Adding an account that is already a member succeeds, changes nothing, and reports `changed: false`; the group holds the member once                                      | ✅     |
| APP-AUTO-AUTH-ADDTOGROUP-003        | A group name arriving through a template that the configuration does not declare fails the step, and no group is created for it                                          | ✅     |
| APP-AUTO-AUTH-ADDTOGROUP-004        | A code step adds an account to a group through `context.actions.auth.addToGroup`, with the same props as the step                                                        | ✅     |
| APP-AUTO-AUTH-ADDTOGROUP-005        | A membership an automation adds is recorded in the audit log as `user.groups.changed`, attributed to the automation, with the group added; a repeat records nothing      | ✅     |
| APP-AUTO-AUTH-ADDTOGROUP-006        | A run someone started by hand answers an account that does not exist with `Resource not found`, never with the id it was given; a run nobody started keeps naming the id | ✅     |
| APP-AUTO-AUTH-ADDTOGROUP-REGRESSION | An automation grants a group membership, idempotently, from a step and from code, refuses an undeclared group, and leaves an audit trail                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/auth/add-to-group.ts`
- **E2E Spec**: `specs/automations/actions/auth/add-to-group.spec.ts`
- **Validate-time refusal**: `APP-AUTH-GROUPS-042` in `docs/user-stories/as-developer/authentication/groups.md`
