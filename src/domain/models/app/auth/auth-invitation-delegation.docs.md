# Delegated Invitations

> Let a role other than admin invite people, who then receive the inviter's own grants under the invited role.

Use when the person asks: "let client admins invite their own team", "managers can invite people", "who besides the admin can send invitations?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles:
    - { name: engineer, level: 80 }
    - { name: customer-admin, level: 40, canInvite: true }
    - { name: customer-member, level: 20 }
  scopeTables: [clients]
tables: [{ name: clients, fields: [{ id: 1, name: name, type: single-line-text }] }]
```

By default only admins invite. `canInvite: true` lets another role invite too, through the same `POST /api/auth/admin/invite-user`. An invitee of a delegated inviter receives the inviter's own grants, under the invited role: one grant per scope table, naming every record the inviter reaches. An admin's invitee receives no grants; assign them separately (**Access Grants**).

## Constraints

- A delegated inviter cannot invite a role above her own level. The answer is `404`.
- She cannot invite a role that opens the operator console, whatever the levels.
- When no email can leave, her answer carries `invitationSent: false` and no link: an administrator resends the invitation and passes its link on.
- She cannot list, resend or revoke invitations. Those stay with admins and answer `404`, since they range over every invitation in the app.

## Prove it live

As a customer-admin, inviting a `customer-member` succeeds and the invitee reaches the same clients; inviting an `engineer` answers `404`.
