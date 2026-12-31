# Access Requests

> **Feature Area**: Authentication — Invitations and roles
> **Schema**: `src/domain/models/app/auth/access-requests.ts` (`AuthAccessRequestsSchema`)
> **API Routes**: `POST /api/auth/access-requests`, `GET /api/auth/access-requests`, `DELETE /api/auth/access-requests/{id}`, `POST /api/auth/access-requests/{id}/approve`, `POST /api/auth/access-requests/{id}/decline`, and the decision links' page and confirmation
> **E2E Specs**: `specs/authentication/access-requests.spec.ts`
> **Decision**: DEC-1456, amended by DEC-1468

---

## US-AUTH-ACCESS-REQUESTS: Ask an administrator for access

**As a** developer of an app whose members may not invite people or change their own role,
**I want to** let a signed-in person ask an administrator to invite someone, or to give her a role, and let the administrator decide from the email or the API,
**so that** access grows through the people who hold it, without handing them an administrator's power.

### Configuration

```yaml
auth:
  strategies:
    - type: emailAndPassword
  roles:
    - name: member
      level: 30
    - name: viewer
      level: 10
  accessRequests:
    roles: [viewer, member] # what a request may ask for; never an administrator role
    kinds: [invite, role] # default: both
    requesters: [member, viewer] # default: every role that is not an approver
    approvers: [admin] # default: every administrator role
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-ACCESS-REQUESTS-001        | The server refuses to start, naming the key and the role, when access requests name a role the app does not have, ask for an administrator role, name an approver role that is not an administrator role, or name a role as both requester and approver                                                                                                                                                                                         | ✅     |
| API-AUTH-ACCESS-REQUESTS-002        | A member asks to have an address invited as a viewer and is answered 202 with the request's id; each administrator is emailed the request, its note shown as text, with Approve and Decline links; opening Approve decides nothing until its button is pressed; then the address receives an invitation as a viewer, the member is emailed that it was approved, and the request is gone                                                        | ✅     |
| API-AUTH-ACCESS-REQUESTS-003        | An invitation request is answered with the same status and body whether the address has an account, has none, is banned or is already invited, and a repeated request returns the pending request's id; approving it for an address that has an account sends no invitation, and the member is told only that it was approved                                                                                                                   | ✅     |
| API-AUTH-ACCESS-REQUESTS-004        | A member asks for a role herself; an administrator approves it through the API and her next request is judged by the new role, the change recorded as a role change; a declined request leaves her role as it was and she is emailed that it was declined                                                                                                                                                                                       | ✅     |
| API-AUTH-ACCESS-REQUESTS-005        | A request is refused with 400 before anything is stored or sent when it asks for a role the configuration does not list, a kind it does not accept, a role the requester already holds, or an invitation to an address outside the allowed email domains; a person's 21st pending request is refused with 429                                                                                                                                   | ✅     |
| API-AUTH-ACCESS-REQUESTS-006        | Only the roles allowed act: a role that may not request is answered 404; a member deciding, or withdrawing another person's request, is answered 404 exactly as for an id that does not exist; a requester withdraws her own; a second decision is 409; a read-only API key may list but neither make nor decide; an OAuth access token is answered as no credential; an administrator acting as a member can neither make nor decide a request | ✅     |
| API-AUTH-ACCESS-REQUESTS-007        | A decision link answers 404 on its page and on its confirmation when its recipient no longer holds an approver role, when her role's network rules do not allow the address it is opened from, or when she is held for compulsory two-step verification; 409 once the request is decided; and the same answer whatever session the browser holds                                                                                                | ✅     |
| API-AUTH-ACCESS-REQUESTS-008        | A request pending for more than 30 days is answered as absent on the list, the decision routes and its links, and is deleted, with its expiry recorded in the audit log                                                                                                                                                                                                                                                                         | ✅     |
| API-AUTH-ACCESS-REQUESTS-009        | A person's data export lists her pending requests with the address and the note she wrote; erasing her deletes them outright; and no audit entry or security event holds an address or a note                                                                                                                                                                                                                                                   | ✅     |
| API-AUTH-ACCESS-REQUESTS-010        | Making, approving, declining and withdrawing a request are recorded in the audit log under the person who acted, with the kind and the role; an approval then reaches the security event stream as `auth.access_request.approved`                                                                                                                                                                                                               | ✅     |
| API-AUTH-ACCESS-REQUESTS-011        | After the configuration stops listing a role, a pending request for it can no longer be approved: the approval answers 409 and the request is deleted                                                                                                                                                                                                                                                                                           | ✅     |
| API-AUTH-ACCESS-REQUESTS-012        | A second decision on a request already decided answers 409 from the request itself, until the request's 30 days are over, even when the audit log no longer holds the first decision                                                                                                                                                                                                                                                            | ✅     |
| API-AUTH-ACCESS-REQUESTS-013        | The hourly bound on requests naming one address counts each requester apart: once a member has used it for an address, another member's request for the same address is still answered 202                                                                                                                                                                                                                                                      | ✅     |
| API-AUTH-ACCESS-REQUESTS-014        | An approval whose invitation the invitation rules refuse (the address is no longer in the allowed domains) answers with that refusal, records no approval, mails the requester nothing, and leaves the request pending, where it can still be declined                                                                                                                                                                                          | ✅     |
| API-AUTH-ACCESS-REQUESTS-REGRESSION | A member asks, an administrator decides from the email or the API, and nothing leaks on the way                                                                                                                                                                                                                                                                                                                                                 | ✅     |

### Behaviour

- **Two kinds.** `invite` asks that an address be invited with a role; `role` asks that the requester hold a role herself. Approving an `invite` request sends the invitation exactly as an administrator's invitation is sent; approving a `role` request changes the role exactly as an administrator's change does.
- **No request reveals an account.** The answer to an `invite` request is the same whatever the address is, and the requester is only ever told "approved" or "declined".
- **Approvers are administrators.** An approver role must be an administrator role, and no request may ask for one: an administrator is made by an administrator.
- **The decision links** are the approval email's: signed, bound to one request, one recipient and one decision; opening one decides nothing; the recipient must still be an approver, allowed by her network rules and enrolled where two-step verification is compulsory, when she confirms.
- **Lifetime.** A decided or withdrawn request is closed at once: its address and note are erased, and it keeps only what the audit log holds (kind, role, state, dates) so a second decision answers 409. It is deleted when it is 30 days old, and with the requester when she is erased. The audit log keeps the fact, never the address or the note.
- **An approval that cannot be carried out changes nothing**: when the invitation rules refuse the invitation or the role change is refused, the approval answers why, nothing is recorded or mailed, and the request stays pending.
- **Not here**: deciding in the operator console, which is read-only; a request for one page or one record; a request from someone without an account.

#### Unit-level contracts (covered by unit tests, not E2E)

- The caller of every access-request route is resolved by the one account gate every API route goes through, so a session, a bearer session token, an API key and a held or outside caller are judged alike; an OAuth access token and an impersonated session are refused at that route, not per caller type.
- The invitation an approval sends is issued by the same use-case the administrator's invitation route calls, so every rule on invitations applies to it without being restated.
- The role change an approval makes goes through the same use-case as an administrator's change, which records `user.role.changed` and applies the role-change session rules.
- The request's note is stored as text and passed to the mail template as text, never as markup.
- An approval claims the request, carries out the act, then records and mails; a refusal or failure of the act releases the claim, so no road leaves a request lost or an approval recorded for nothing.
- The address an `invite` request names is judged by the same allowed-domain and claimed-domain check the administrator's invitation calls, not a second copy of it.
- The decision link refuses the requester herself, as the API decision does.
- The account gate lets the decision link's path through for `GET` and `POST` only.
- The hourly bound on requests naming an address is keyed by requester and address.

### Implementation References

- **Schema**: `src/domain/models/app/auth/access-requests.ts`
- **Invitations**: the administrator's invitation route of `invitation-lifecycle.md`
- **Decision links**: the approval email's links of `as-developer/automations/actions/approval-email.md`
- **E2E Spec**: `specs/authentication/access-requests.spec.ts`

---

## Regression Tests

| Spec ID                               | Workflow                                                                  | Status |
| ------------------------------------- | ------------------------------------------------------------------------- | ------ |
| `API-AUTH-ACCESS-REQUESTS-REGRESSION` | A member asks, an administrator decides from the email or the API, safely | `[x]`  |

---

## Coverage Summary

| User Story              | Title                           | Spec Count | Status   |
| ----------------------- | ------------------------------- | ---------- | -------- |
| US-AUTH-ACCESS-REQUESTS | Ask an administrator for access | 14         | Complete |
| **Total**               |                                 | **14**     |          |
