# Auth Actions

> Managing user accounts from inside a workflow: provisioning, role changes, and moderation.

`auth` steps create, invite, promote and ban accounts through the same user store and access control as sign-in. The app needs an `auth` block.

```yaml
- name: invite
  type: auth
  operator: inviteUser
  props:
    email: '{{trigger.data.record.email}}'
    name: '{{trigger.data.record.first_name}} {{trigger.data.record.last_name}}'
    role: coworker
    expiresIn: 48h
```

| Operator                  | Props                                               | Does                                                                           |
| ------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------ |
| `createUser`              | `email`, `name`, `password?`, `role?`               | Creates an account; the password is generated when omitted                     |
| `inviteUser`              | `email`, `name?`, `role`, `expiresIn?`, `ifExists?` | Emails an invitation; the invitee chooses their own password                   |
| `assignRole`              | `userId`, `role`                                    | Assigns a role (built-in or custom) to an existing account                     |
| `banUser`                 | `userId`, `reason?`                                 | Bans an account and signs it out everywhere, storing the reason on the account |
| `unbanUser`               | `userId`                                            | Lifts a ban                                                                    |
| `addToGroup`              | `userId`, `group`                                   | Adds an existing account to a group declared in `auth.groups`                  |
| `removeFromGroup`         | `userId`, `group`                                   | Removes an account from a group                                                |
| `registerOAuthClient`     | `name`, `redirectUri`                               | Registers a sign-in client for another app; outputs `clientId`, `clientSecret` |
| `rotateOAuthClientSecret` | `clientId`                                          | Replaces a sign-in client's secret; outputs `clientId`, `clientSecret`         |
| `deleteOAuthClient`       | `clientId`                                          | Deletes a sign-in client; outputs `clientId`, `deleted`                        |
| `grantAccess`             | `userId`, `table`, `recordId`, `role`               | Gives an account one record of a scope table under a role                      |
| `revokeAccess`            | `userId`, `table`, `recordId`, `role?`              | Takes one record of a scope table away from an account                         |
| `listGrantees`            | `table`, `recordId`, `role?`                        | Lists the accounts granted one record; outputs `grantees`, `count`             |

<!-- sovrium:options AuthActionSchema -->

## Inviting and creating accounts

`inviteUser` emails a single-use link; the invitee chooses a password and signs in with the role the step named. `name` defaults to the part of the address before `@`, and `expiresIn` (`48h`, `7d`) overrides `auth.invitationTokenExpiry`.

| Situation                                            | `invitationSent` | `alreadyExists` | `userId`        |
| ---------------------------------------------------- | ---------------- | --------------- | --------------- |
| New address                                          | `true`           | `false`         | the new account |
| An account still waiting on its invitation           | `true`           | `true`          | that account    |
| An account that signs in, `ifExists: skip` (default) | `false`          | `true`          | that account    |
| An account that signs in, `ifExists: fail`           | the step fails   | —               | —               |

`createUser` creates an account directly, with the default role when `role` is omitted. A generated password is never sent: invite the person, or send a reset link.

```yaml
- name: provision
  type: auth
  operator: createUser
  props:
    email: '{{trigger.data.email}}'
    name: '{{trigger.data.name}}'
    role: member
```

:::details When an invitation is refused or resent

- An unknown literal `role` is refused by `sovrium validate`; a templated one, or a malformed address, fails the step and creates nothing.
- A pending account is invited again in both modes, and its earlier link stops working. An account that signs in is never changed.
- With no SMTP server, the message goes to the server log and the invitation still exists.
- A person whose action started the run is named as the sender; that grants the invitee none of their access.

:::

## Roles and bans

```yaml
- name: promote
  type: auth
  operator: assignRole
  props: { userId: '{{trigger.data.user_id}}', role: admin }
```

`assignRole`, `banUser` and `unbanUser` go through the same guard as the admin endpoints, and are recorded in the audit log under the automation's name. A ban ends every session the account holds and stops its API keys, as an administrator's ban does.

:::details When a role change or ban is refused

- A role the app has not declared is refused.
- The last admin cannot be demoted, and the last admin able to sign in cannot be banned. The step fails, and so does the run: gate the step with a filter.
- In a run started by hand, an account that does not exist reads `Resource not found`.

:::

## Group membership

`addToGroup` and `removeFromGroup` manage membership of the groups in `auth.groups`. Both are idempotent and answer `{ userId, group, changed }`, so a workflow can mirror a field on every change.

```yaml
- name: join-facilitation
  type: auth
  operator: addToGroup
  props: { userId: '{{trigger.data.user_id}}', group: facilitation }
```

:::details When a membership change is refused

- A group the config does not declare is refused at validation, or fails the step when templated.
- An add past the group's `maxMembers` fails the step.

:::

## Access grants

With `auth.scopeTables`, `grantAccess` gives an account one record under a role and `revokeAccess` takes it away. Both are idempotent; a change applies on the account's next request.

```yaml
- name: grant
  type: auth
  operator: grantAccess
  props:
    userId: '{{trigger.data.userId}}'
    table: projects
    recordId: '{{trigger.data.projectId}}'
    role: client
```

`listGrantees` answers `{ grantees, count }`, each `{ id, email, name, role }`, so a loop reaches everyone who sees a record:

```yaml
automations:
  - name: ready-to-test
    trigger:
      type: webhook
      method: POST
    actions:
      - name: team
        type: auth
        operator: listGrantees
        props:
          table: projects
          recordId: '{{trigger.data.projectId}}'
      - name: notify
        type: loop
        operator: each
        props:
          items: '{{steps.team.grantees}}'
          actions:
            - name: mail
              type: email
              operator: send
              props:
                to: '{{loop.item.email}}'
                subject: 'Ready to test: {{trigger.data.projectName}}'
                body: '<p>Hello {{loop.item.name}}, the build is ready for you to test.</p>'
```

:::details When a grant is refused

- A table not in `auth.scopeTables`, or an undeclared role, is refused at validation, or fails the step when templated.
- In a run started by hand, the person must be able to update the record to change its grants, or read it to list them; otherwise `Resource not found`.
- In a run nobody started, a missing or trashed record fails with `auth.grantAccess: recordId '<id>' is no record of '<table>'`.

:::

## Sign-in clients

The app is an OpenID Connect provider. `registerOAuthClient` gives another app a client of its own, answering `clientId` and `clientSecret`; the secret reads `***` in the run history.

```yaml
automations:
  - name: register-sign-in-client
    trigger:
      type: record
      table: apps
      events: [create]
    actions:
      - name: register
        type: auth
        operator: registerOAuthClient
        props:
          name: '{{trigger.data.record.slug}}'
          redirectUri: 'https://{{trigger.data.record.slug}}.cloud.example.com/api/auth/callback/sovrium-cloud'
      - name: keep
        type: record
        operator: update
        props:
          table: apps
          filter:
            conditions: [{ field: id, operator: equals, value: '{{trigger.data.record.id}}' }]
          data:
            sso_client_id: '{{steps.register.clientId}}'
            sso_client_secret: '{{steps.register.clientSecret}}'
```

`rotateOAuthClientSecret` replaces the secret at once. `deleteOAuthClient` answers `deleted: false` for a client that does not exist.

:::details When a client is refused

- `redirectUri` must be an absolute `https` address without a fragment (`http` only on a loopback host).
- The client is fixed otherwise: PKCE, authorization code only, `openid email profile`, no consent screen, and never a client of the app's MCP server.

:::
