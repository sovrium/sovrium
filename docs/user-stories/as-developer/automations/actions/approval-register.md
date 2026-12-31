# Action Pattern: Approval → Register Roundtrip

> **Feature Area**: Automations - Approval-to-Registration Token Roundtrip
> **Schema**: composed from the `approval` (`request`), `auth` (`createUser`) and `email` (`send`) actions
> **E2E Specs**: `specs/automations/actions/approval-register.spec.ts` (platform-level, app-agnostic)

## US-AUTOMATIONS-ACTIONS-APPROVAL-REGISTER: Admin request → approve → register roundtrip

**As a** developer building an invitation-only app,
**I want to** wire an access-request → admin-approval → user-registration flow as a single pause-resume automation where approval resumes a `createUser` and an emailed password-reset link,
**so that** a requester can be approved by an admin and then complete registration via a delivered token link — end to end, testable.

### Overview

The `approval` action **pauses the run** (`waiting-approval`) and resolves via a run-scoped endpoint that **resumes** the original run ([DEC-037](../../../decisions.md)). This story composes that pause-resume engine into the registration roundtrip as a **single automation**: a `request-access` automation whose FIRST action is an `approval` (`request`) — which pauses — followed by `auth: createUser` (provisions the requester **without a password**) and `email: send` (delivers a password-reset link). Approving via `POST /api/automations/runs/:runId/approvals/:approvalId/approve` resumes the run; createUser provisions the user and the invitation email goes out. The requester then completes registration through Better Auth's reset-password token flow.

**One pausing automation, not two chained ones.** The createUser and the invite are the actions AFTER the approval in the same run, resumed by the approve endpoint (DEC-037). A second automation triggered by a status field would add a side channel, and would not run for a status written directly in the database, since record triggers dispatch at the application layer (`trigger-record-event.ts`).

**Token→credentials mechanism: reset-password (not magic-link).** `createUser` provisions the requester with NO usable password (the `password` prop is omitted, so Better Auth auto-generates one the requester never learns). The `emailAndPassword` strategy — already declared by this app — ships `POST /api/auth/request-password-reset` (delivers a token via the `sendResetPassword` email callback) and `POST /api/auth/reset-password` (`{ token, newPassword }`), which **creates the credential account on first use** for a password-less user, after which `POST /api/auth/sign-in/email` works. This is the only mechanism that (a) works for a createUser-provisioned user, (b) the `email` action can deliver as a link, and (c) comes with the already-declared `emailAndPassword` strategy, with no `magicLink` strategy to add. Magic-link would require declaring an extra `auth.strategies` entry and would only mint a session, leaving the requester with no password for subsequent sign-ins.

It uses no schema of its own: it composes the `approval` / `auth` / `email` actions and the DEC-037 resolution endpoint. The acceptance criteria assert the roundtrip: a pending request that pauses before createUser, a createUser on resume, a delivered reset-password email, a completed reset-password registration.

### Configuration

A SINGLE pause-resume automation (DEC-037): the `approval` action is first and pauses the run; `createUser` (no `password` — provisioned password-less) and the reset-password invite are the actions AFTER it, withheld until an admin approves via the run-scoped endpoint.

```yaml
tables:
  - name: access_requests
    fields:
      - { name: email, type: single-line-text, required: true }
      - {
          name: status,
          type: single-select,
          options: [pending, approved, rejected],
          default: pending,
          required: true,
        }

automations:
  - name: request-access
    trigger: { type: webhook, method: POST }
    actions:
      - name: requireApproval
        type: approval
        operator: request
        props:
          approvers: all-admins
          message: 'Approve access for {{trigger.data.email}}?'
          timeout: '72h'
          onTimeout: reject
      - name: createUser
        type: auth
        operator: createUser
        props:
          # No `password` — the requester is provisioned password-less and
          # completes setup via the reset-password token flow below.
          email: '{{trigger.data.email}}'
          name: '{{trigger.data.email}}'
          role: member
      - name: sendInvite
        type: email
        operator: send
        props:
          to: '{{trigger.data.email}}'
          subject: "You're approved — set your password"
          body: '<p>Welcome! <a href="http://localhost/reset-password">Set your password</a>.</p>'
```

**Resolution & registration flow:**

1. `POST /api/automations/request-access/webhook` → the `approval` action pauses the run (`waiting-approval`); a pending row in `system.automation_approval_requests` carries the paused `run_id`. `createUser` does NOT run yet.
2. An admin approves: `POST /api/automations/runs/:runId/approvals/:approvalId/approve` → the run RESUMES; `createUser` provisions the password-less user and `sendInvite` delivers the reset-password link.
3. The requester completes registration: `POST /api/auth/request-password-reset` (token delivered by `sendResetPassword`) → `POST /api/auth/reset-password` `{ token, newPassword }` (creates the credential account) → `POST /api/auth/sign-in/email` succeeds.

### Acceptance Criteria

| Spec ID                                                                                                                                                                                             | Criterion                                                                                                                               | Status |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-APPROVAL-REGISTER-001                                                                                                                                                         | A request fires an `approval` that PAUSES the run: a pending approval row exists AND the downstream `createUser` has NOT run            | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REGISTER-002                                                                                                                                                         | Approving via `POST /api/automations/runs/:runId/approvals/:approvalId/approve` RESUMES the run; `createUser` provisions the requester  | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REGISTER-003                                                                                                                                                         | On resume, a reset-password invitation email (linking to `/reset-password`) is delivered to the requester                               | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REGISTER-004                                                                                                                                                         | The requester completes registration via the reset-password token (`request-password-reset` → `reset-password`) and can `sign-in/email` | ✅     |
| The matching `APP-AUTOMATION-ACTION-APPROVAL-REGISTER-REGRESSION` (request → pause → approve → resume → createUser → reset-password invite → register → sign in) is the consolidated workflow test. |

> **Spec cross-refs**: the dedicated platform spec is `specs/automations/actions/approval-register.spec.ts`.

### Implementation Notes

- **Composed**: the `approval` (`request`), `auth` (`createUser`) and `email` (`send`) actions, and
  the DEC-037 run-scoped approve endpoint.
- **Reset-password token, not magic-link**: the requester is provisioned password-less; the
  `emailAndPassword` reset-password flow creates the credential account on first use, so the
  requester ends with a password they can sign in with.

### Implementation References

- **Composed from**: `src/domain/models/app/automations/actions/approval/request.ts`, `src/domain/models/app/automations/actions/auth/` (`createUser`), `src/domain/models/app/automations/actions/email/` (`send`)
- **Pause/resume engine (DEC-037)**: `src/application/use-cases/automations/run-automation.ts`, `src/application/use-cases/automations/resolve-automation-approval.ts`, `src/presentation/api/automations/routes.ts` (`POST /api/automations/runs/:runId/approvals/:approvalId/approve`)
- **Registration token flow**: Better Auth `emailAndPassword` `sendResetPassword` callback + `POST /api/auth/request-password-reset` → `POST /api/auth/reset-password` (`src/infrastructure/auth/better-auth/auth.ts`, `email-handlers.ts`)
