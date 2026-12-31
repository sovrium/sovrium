# Auth Actions

> Create or invite user accounts from inside a workflow, through the same user store and access control as sign-in.

Use when the person asks: "invite each new coworker when HR adds them", "give every new client an account", "send the new member an invitation that expires in two days".

## Operation

No operation ships for this yet: edit the config below.

## Config

The app needs an `auth` block.

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: coworker, level: 30 }] }
tables:
  - name: staff
    fields:
      - { id: 1, name: email, type: email }
      - { id: 2, name: first_name, type: single-line-text }
      - { id: 3, name: last_name, type: single-line-text }
automations:
  - name: invite-coworker
    trigger: { type: record, table: staff, events: [create] }
    actions:
      - name: invite
        type: auth
        operator: inviteUser # or createUser
        props:
          email: '{{trigger.data.record.email}}'
          name: '{{trigger.data.record.first_name}} {{trigger.data.record.last_name}}'
          role: coworker
          expiresIn: 48h
          ifExists: skip # the default; fail stops the run
```

<!-- sovrium:options AuthActionSchema -->

## Constraints

- `inviteUser` (`email`, `role`, optional `name`, `expiresIn`, `ifExists`) emails a single-use link; the invitee chooses a password and signs in with the role the step named. `name` defaults to the part of the address before `@`, and `expiresIn` (`48h`, `7d`) overrides `auth.invitationTokenExpiry`.
- `createUser` (`email`, `name`, optional `password`, `role`) creates an account directly, with the default role when `role` is omitted. The password is generated when omitted, and a generated password is never sent: invite the person, or send a reset link.
- The run history, and the answer to whoever starts the automation, show `***` for the password of `createUser`. To hand it over, send it in an email step or name it in a `webhook/response` step.
- A password under 8 characters is hidden only where it stands alone: use 8 or more. One a step rewrote (upper case, an encoding) is not recognised: pass it on as it is. A date or address equal to the password reads `***` too.
- A replay reuses a password the run was sent; one a step made up is not kept, so the replayed step fails: start the automation again.
- Other operators: `assignRole`, `banUser`, `unbanUser`, `addToGroup`, `removeFromGroup` (see **Auth Actions: Roles, Bans and Groups**); `grantAccess`, `revokeAccess`, `listGrantees` (see **Auth Actions: Record Access Grants**); `registerOAuthClient`, `rotateOAuthClientSecret`, `deleteOAuthClient` (see **Auth Actions: Sign-in Clients**); `listOrganizations`, `closeOrganization`, `eraseOrganization` (see **Erasing an Organization**).

## Constraints on what `inviteUser` answers

- A new address: `invitationSent: true` once a mail server took the email, `alreadyExists: false`, `userId` the new account.
- An account still waiting on its invitation: `invitationSent` as above, `alreadyExists: true`, `userId` that account. It is invited again in both modes, and its earlier link stops working.
- An account that signs in, `ifExists: skip` (default): `invitationSent: false`, `alreadyExists: true`, `userId` that account. An account that signs in is never changed.
- An account that signs in, `ifExists: fail`: the step fails.

## Constraints on refusals

- An unknown literal `role` is refused by `sovrium validate`; a templated one, or a malformed address, fails the step and creates nothing.
- With no SMTP server, or one that refuses the message, `invitationSent` is `false` and the invitation still exists. The run never holds its link: an administrator resends it from the console and passes the link on.
- A person whose action started the run is named as the sender; that grants the invitee none of their access.

## Prove it live

Add a staff row with your own address: an invitation email arrives, and the run shows `invitationSent: true` with the new `userId`.
