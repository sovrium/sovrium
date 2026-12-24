# Auth Actions: Roles, Bans and Groups

> Change an account's role, ban or unban it, and add it to or remove it from a group, from inside a workflow, under the same guard as the admin endpoints.

Use when the person asks: "make them an admin when the contract is signed", "ban the account when the subscription is cancelled", "add the new hire to the facilitation group", "keep group membership in step with this field".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  groups: [{ name: facilitation, maxMembers: 50 }]
automations:
  - name: promote-and-join
    trigger: { type: webhook, method: POST }
    actions:
      - name: promote
        type: auth
        operator: assignRole # or banUser (reason), unbanUser
        props: { userId: '{{trigger.data.body.user_id}}', role: admin }
      - name: join
        type: auth
        operator: addToGroup # or removeFromGroup
        props: { userId: '{{trigger.data.body.user_id}}', group: facilitation }
```

## Constraints on roles and bans

- `assignRole` (`userId`, `role`) assigns a role, built-in or custom, to an existing account.
- `banUser` (`userId`, optional `reason`) bans an account and signs it out everywhere, storing the reason on the account. A ban ends every session the account holds and stops its API keys, as an administrator's ban does. `unbanUser` (`userId`) lifts it.
- All three go through the same guard as the admin endpoints, and are recorded in the audit log under the automation's name.
- A role the app has not declared is refused.
- The last admin cannot be demoted, and the last admin able to sign in cannot be banned. The step fails, and so does the run: gate the step with a filter.
- In a run started by hand, an account that does not exist reads `Resource not found`.

## Constraints on groups

- `addToGroup` and `removeFromGroup` (`userId`, `group`) manage membership of the groups in `auth.groups`.
- Both are idempotent and answer `{ userId, group, changed }`, so a workflow can mirror a field on every change.
- A group the config does not declare is refused at validation, or fails the step when templated.
- An add past the group's `maxMembers` fails the step.

## Prove it live

Post `{ "user_id": "<an account id>" }` to the webhook: the console's Users page shows the account as admin and a member of facilitation, and the audit log names the automation.
