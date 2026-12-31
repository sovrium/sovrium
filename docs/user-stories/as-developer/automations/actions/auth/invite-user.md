# Action Type: Auth — Invite User

> **Feature Area**: Automations - Auth Action - Invite User
> **Schema**: `src/domain/models/app/automations/actions/auth/invite-user.ts`

## US-AUTOMATIONS-ACTIONS-AUTH-INVITE-USER: Invite User Action

**As a** developer,
**I want to** invite a person by email from an automation,
**so that** a new row in my data — a hired candidate, a signed client — turns into an account its owner activates with a password they choose, without an operator sending the invitation by hand.

### Overview

The `inviteUser` operator issues exactly the invitation an operator issues from the console (`POST /api/auth/admin/invite-user`): the account is created with no password, a single-use invitation link is stored, and the invitation email is sent. The invitee opens the link, chooses a password and is signed in with the role the step named. The step runs the same invitation code in-process; it makes no HTTP call to its own server and needs no API key.

| Prop        | Required | Meaning                                                                                                                                                                                        |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `email`     | yes      | Address the invitation goes to. Trimmed and lower-cased; a malformed address fails the step.                                                                                                   |
| `name`      | no       | Display name used in the email and on the account. Defaults to the part of the address before the `@`, as the console does.                                                                    |
| `role`      | yes      | Role the account holds: a built-in role, an admin-tier role, or one declared in `auth.roles`. A literal unknown name is refused when the app is validated; a templated one when the step runs. |
| `expiresIn` | no       | Lifetime of the link, same grammar as `auth.invitationTokenExpiry` (`"72h"`, `"7d"`, or milliseconds). Defaults to `auth.invitationTokenExpiry`, then 72h.                                     |
| `ifExists`  | no       | `skip` (default) or `fail`: what happens when the address already belongs to an account that signs in.                                                                                         |

The step output is `{ invitationSent, userId, alreadyExists }`, so later steps can branch on it:

| Situation                                             | `invitationSent` | `alreadyExists` | `userId`        |
| ----------------------------------------------------- | ---------------- | --------------- | --------------- |
| New address                                           | `true`           | `false`         | the new account |
| Address of an account still waiting on its invitation | `true`           | `true`          | that account    |
| Address of an account that signs in, `ifExists: skip` | `false`          | `true`          | that account    |
| Address of an account that signs in, `ifExists: fail` | the step fails   | —               | —               |

`invitationSent` is `true` once a mail server took the email. With no SMTP server it is `false`: the invitation exists, the run never holds its link, and an administrator resends it from the console.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: coworker
  invitationTokenExpiry: 7d

tables:
  - id: 1
    name: hires
    fields:
      - id: 1
        name: email
        type: email
      - id: 2
        name: first_name
        type: single-line-text
      - id: 3
        name: last_name
        type: single-line-text

automations:
  - name: onboard-hire
    trigger:
      type: record
      table: hires
      events: [create]
    actions:
      - name: invite
        type: auth
        operator: inviteUser
        props:
          email: '{{trigger.data.record.email}}'
          name: '{{trigger.data.record.first_name}} {{trigger.data.record.last_name}}'
          role: coworker
          expiresIn: 48h
          ifExists: skip
```

### Design Decisions

- **`ifExists` defaults to `skip`.** The console's endpoint answers an onboarded address with a 422 because a person is looking at the screen and can act on it. An automation has nobody watching: record triggers re-fire on edits, imports replay, and two systems can name the same person. Failing the run there aborts every later step for a situation that is usually fine, so the default succeeds, sends nothing, and says so (`invitationSent: false`, `alreadyExists: true`, with the existing account's id). `ifExists: fail` restores the endpoint's strictness for flows where a duplicate is a real error. An existing account is never modified — its role and name stay as they are.
- **A pending account is invited again in both modes**, as the endpoint does: its earlier link stops working and a fresh one is sent. `alreadyExists` is `true` there, because the account existed before the step.
- **Attribution records who, not their authority.** When a person is behind the run — they created the record, submitted the form, or started the automation by hand — the invitation names them as its sender: the console's pending-invitation list shows their address and the email's `$inviterName` is their name. With nobody behind the run (a webhook, a schedule) the invitation records no sender. The sender does not bound the invitation: the role and scope are the ones the configuration wrote, as with `assignRole` and `createUser`, and the invitee does not inherit the sender's scope assignments. The configuration author, not the person whose action fired the trigger, decides who joins with which role.
- **`expiresIn` is literal-only**, like `auth.invitationTokenExpiry`, so a malformed lifetime is refused when the app is validated rather than on the first run.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                 | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTO-AUTH-INVITEUSER-001        | `inviteUser` creates an account without a password, holding the named role, and sends the invitee an email whose link carries a single-use token; the step reports `invitationSent: true, alreadyExists: false` with the new account's id | ✅     |
| APP-AUTO-AUTH-INVITEUSER-002        | The invitee opens the link, chooses a password and is signed in with the role the step named; before accepting, the account cannot sign in and is listed as a pending invitation                                                          | ✅     |
| APP-AUTO-AUTH-INVITEUSER-003        | With `ifExists` left at its default, the address of an account that signs in is skipped: the step succeeds, sends nothing, leaves the account unchanged and reports `invitationSent: false, alreadyExists: true` with its id              | ✅     |
| APP-AUTO-AUTH-INVITEUSER-004        | With `ifExists: fail`, the address of an account that signs in fails the step, sends nothing and leaves the account unchanged                                                                                                             | ✅     |
| APP-AUTO-AUTH-INVITEUSER-005        | An address whose invitation is still pending is invited again: the earlier link stops working, the new one works, and the step reports `invitationSent: true, alreadyExists: true`                                                        | ✅     |
| APP-AUTO-AUTH-INVITEUSER-006        | The link lives for `expiresIn` when it is set, and for `auth.invitationTokenExpiry` when it is not                                                                                                                                        | ✅     |
| APP-AUTO-AUTH-INVITEUSER-007        | When a person's action started the run, the invitation names them as its sender in the pending list and in the email; a run nobody started records no sender                                                                              | ✅     |
| APP-AUTO-AUTH-INVITEUSER-008        | A later step reads `invitationSent`, `alreadyExists` and `userId` from the step, so a workflow can act only on people it actually invited                                                                                                 | ✅     |
| APP-AUTO-AUTH-INVITEUSER-009        | With no SMTP server configured the invitation is still issued, and the step reports `invitationSent: false`, without the link                                                                                                             | ✅     |
| APP-AUTO-AUTH-INVITEUSER-010        | A templated role the app does not know, or a malformed address, fails the step and creates neither an account nor an invitation                                                                                                           | ✅     |
| APP-AUTO-AUTH-INVITEUSER-011        | A literal role the app does not know is refused when the app is validated, naming the automation, the step and the role                                                                                                                   | ✅     |
| APP-AUTO-AUTH-INVITEUSER-REGRESSION | An automation invites a person who then activates their account, skips or refuses an existing one, re-invites a pending one, honours the link lifetime and records who sent it                                                            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/auth/invite-user.ts`
- **E2E Spec**: `specs/automations/actions/auth/invite-user.spec.ts`
- **Invitation use-cases reused in-process**: `src/application/use-cases/auth/admin-invitation.ts` and `src/application/use-cases/auth/invitation-issuance.ts`
- **Console counterpart**: `POST /api/auth/admin/invite-user`, specified in `docs/user-stories/as-business-admin/user-management/admin-invitation-flow.md`
