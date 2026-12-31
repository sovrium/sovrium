# Action Channel: Approving From the Approval Email

> **Feature Area**: Automations - Approval Action, email channel
> **Schema**: `src/domain/models/app/automations/actions/approval/request.ts` (`notifyVia`, `decideByEmail`)
> **E2E Specs**: `specs/automations/actions/approval-email.spec.ts`
> **Companion Story**: [approval.md](./approval.md) (`US-AUTOMATIONS-ACTIONS-APPROVAL` — who may resolve a request, the pause and the resume, the timeout)

## US-AUTOMATIONS-ACTIONS-APPROVAL-EMAIL: Approvers Decide From the Email

**As a** developer whose approvers live in their mailbox rather than in the app,
**I want to** email each approver the request with an Approve and a Reject link,
**so that** a manager decides a refund from the email in one click, while only a named approver can decide, once, before the request's deadline.

### Overview

An approver can decide from the email itself, as Jotform's approver does. `notifyVia` (default `email`) sends the request, and `decideByEmail` lets the email carry the decision.

**The request is emailed.** Under `notifyVia: email`, the default, or `both`, creating a request emails each account it names, at that moment: the account that holds a listed address, each holder of a listed role, and every admin for `all-admins`. An address no account holds receives nothing, since nobody could answer through it. The email restates the message, escaped as text, so a value a submitter typed can never become a link or markup in the approver's mailbox.

**`decideByEmail: true` adds two links**, labelled Approve and Reject. Each carries a token signed with the instance secret and bound to the request, the recipient's account, the decision and an expiry: the request's deadline when it has a `timeout`, otherwise 72 hours. Without the key the email carries no link: a link that decides is a credential in a mailbox, and an app asks for it.

**Opening a link decides nothing.** `GET /api/automations/approvals/email?token=<token>` answers a page restating the request with one button. Only the `POST` that button sends (`token` as a form field, to the same path) decides, so a mail scanner or a link preview that fetches every link approves nothing. The `POST` needs no session: the token is the recipient's proof, and it signs nobody in.

**A link is checked as an in-app answer is, failing closed.**

- A token whose signature, request or decision does not match, or whose expiry has passed, is answered `404`, exactly as a request that does not exist. Editing a Reject link into an Approve one is a token that does not match.
- At the moment of the `POST`, the recipient must still be an approver of the request: an admin demoted since the email, or a holder who lost the role, is answered `404`, and the request stays pending for the others.
- A request already decided, from the email, in the app or by its timeout, answers `409` with the status it has, and nothing resumes a second time. A link used after the request's deadline is such a request: the deadline decided.

A decision from the email is recorded as one in the app is: the step's output reads `decision`, `resolvedBy: user` and `resolverId`, the recipient's account. `decideByEmail` with `notifyVia: webhook` is refused when the config is validated, naming the step: the links would have no email to travel in. Decision: DEC-1372.

**Approval email is bounded** (DEC-1379). One webhook request can start a run that raises many approvals, so mail has two limits. A request emails at most 50 accounts, chosen in a fixed order: the listed addresses as written, then the holders of each listed role, then (for `all-admins`) the admins, each group oldest account first; an account counts once, and an approver past the fiftieth answers in the app. One automation sends at most `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` approval emails over the past 60 minutes (200 unless the host sets it; 0 sends none). A request past that ceiling is created as always and answered in the app; its emails are not sent, then or later, and a warning names the automation, the request, how many emails were held back and the variable.

**Silencing this mail.** An app whose approvals leave `notifyVia` unset emails its approvers once SMTP is configured, since `email` is the default. An app that wants no email sets `notifyVia: webhook` on the step, or the ceiling to 0.

### Configuration

```yaml
automations:
  - name: approve-refund
    trigger:
      type: webhook
      method: POST
    actions:
      - name: askManager
        type: approval
        operator: request
        props:
          approvers: ['{{trigger.data.body.manager}}']
          message: 'Refund {{trigger.data.body.amount}} EUR on {{trigger.data.body.order}}?'
          timeout: '48h'
          onTimeout: reject
          onReject: continue
          decideByEmail: true
      - name: recordDecision
        type: record
        operator: create
        props:
          table: refunds
          data:
            order_ref: '{{trigger.data.body.order}}'
            decision: '{{askManager.result.decision}}'
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                            | Status |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-001 | Creating a request emails each account it names its message, escaped as text, and nobody else; without `decideByEmail` the email carries no decision link                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-002 | With `decideByEmail`, opening the Approve link decides nothing, and confirming it approves the request without a session: the run resumes and records the recipient as the resolver                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-003 | The Reject link rejects the request, and a link whose token was altered is answered `404` while the request stays pending                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-004 | Once a request is decided, the same link again, the other link, and an answer in the app are each answered `409` with its status, and the run resumed once                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-005 | A link confirmed after the request's deadline is answered `409` with the status the deadline decided, and decides nothing                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-006 | A recipient who is no longer an approver when confirming, an admin demoted since the email, is answered `404` and the request stays pending, while another approver's link still decides it                                                                          | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-007 | An approval declaring `decideByEmail` with `notifyVia: webhook` is refused when the config is validated, naming the step                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-008 | Past `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` emails in an hour, an automation creates its requests unemailed, answerable in the app, and logs a warning naming the automation and the variable                                                                 | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-009 | A request naming more than 50 accounts emails the first 50 in a fixed order: listed addresses as written, then role holders oldest account first                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-010 | Under compulsory two-factor, an approver who must still enrol is answered `404` by the Approve link, opened or confirmed, with her own session or none, and nothing is decided, while an approver outside the requirement decides from the same browser              | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-011 | Under network rules, an approver whose role may not use the app from the request's address is answered `404` by the Approve link, opened or confirmed, with her own session or none, and nothing is decided, while an approver whose rules allow the address decides | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-012 | Under compulsory two-factor, an approver held when her request was emailed who then enrols decides from that same Approve link with no session and no code, and the request is stored approved by her                                                                | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-013 | A request with `reminders: { every: 24h }` still pending 25 hours later is reminded on the sweep, one email per approver titled Reminder with working decision links, and a second sweep at once reminds no one                                                      | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-014 | Reminders stop at `max`, once the request is decided, and at its deadline: a sweep past each of them emails no one                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-015 | A request with a timeout states its deadline in the instance timezone, Answer by, in its first email and in each reminder                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-016 | Validate refuses reminders every less than an hour, a `max` outside 1 to 10, and reminders on an approval notifying by webhook only, naming the rule                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-017 | Under an approval email ceiling the first email spent, a due reminder is held back with the warning, and the request is still approved in the app                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-018 | An approver demoted since the first email is not reminded, while the approver still holding the role is                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-019 | The hourly approval email ceiling counts from the server's start: past it a request goes unemailed, and once the server is started again the next request is emailed                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-020 | A reminder the email ceiling holds back is not counted: the request records no reminder, the sweep does not report it, and the first sweep the ceiling allows sends it                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-EMAIL-021 | A request due a reminder is reminded however many older requests without reminders wait, and a request whose automation left the config is logged once and reminded no more                                                                                          | ✅     |

### The link answers for its recipient, whatever session the browser holds (`-010` to `-012`)

A decision link is the recipient's credential, so it is judged by the recipient's standing and by nothing else the request carries. The session cookie of whatever browser opens it changes nothing: the link answers the same with the recipient's own session, another account's, or none.

- **An approver held for compulsory two-factor enrolment** (`auth.twoFactor.required`) is answered `404` by her links, on the page and on the confirmation, until her first code is confirmed. The mailbox is not a second factor the requirement accepts; once she has enrolled, her link decides with no session and no code, as for anyone else.
- **An approver whose role's network rules** (`auth.networkAccess`) do not allow the request's address on the `api` surface is answered `404` by her links, as the app answers a credential used from outside its networks. A phone on the office network, or on its VPN, decides from the email. A link is always judged on the `api` surface, so a rule naming only `app` or `console` does not reach email decisions.

Both are answered as a request that does not exist, so nothing tells the holder of a forwarded link whether it is good. An approver neither rule holds decides from the email.

### Reminders while a request waits (`-013` … `-021`)

Jotform reminds an assignee of a task still open and shows when it is due. `reminders` on the approval does the same (DEC-1401):

```yaml
props:
  approvers: ['{{trigger.data.body.manager}}']
  message: 'Refund {{trigger.data.body.amount}} EUR?'
  timeout: '7d'
  onTimeout: reject
  reminders: { every: 24h, max: 3 }
```

- `every` is a duration of at least an hour (`90m`, `24h`, `2d`); `max` is 1 to 10, 3 by default. Once `every` has passed since the request was raised, and again each `every` after the last reminder, each approver is emailed `Reminder: approval requested: <automation>`, at most `max` times. A sweep sends at most one reminder per request: after downtime the server sends one, never the ones it missed.
- A reminder reaches the approvers the first email would reach **at that moment**, in the same fixed order: an account demoted, banned or erased since is not reminded, and one held for enrolment gets no links. With `decideByEmail`, each reminder carries fresh links bound as the first ones are; the first ones keep working.
- Reminders **stop** once the request is decided, by anyone or by its timeout, and at its deadline: none is sent at or after it.
- A request with a `timeout` says when it is due, `Answer by 2026-11-12 09:30 (Europe/Paris)`: its deadline to the minute in the instance timezone (`SOVRIUM_TIMEZONE`), in its first email and in each reminder.
- Reminders are approval emails: they count against `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR`, one per recipient, and past it are held back with the same warning. **A reminder held back is not counted** (DEC-1421 point 13): it uses none of `max`, leaves the interval where it was and is not reported as reminded; the first sweep the ceiling allows sends it, before the deadline.
- **The ceiling counts per server process from its start** (DEC-1421 point 6): a server started again counts afresh, and two instances each count their own.
- **A request records when its next reminder falls due** (DEC-1421 point 11), and the sweep reads only requests due, earliest first, so a backlog of requests that never remind (no `reminders`, an AI agent's request) takes no sweep's room. A request whose automation or paused step can no longer be found is reminded no more, and logged once (point 12).
- A reminder reaches an approver outside her role's network rules as the first email does; her answer is still judged from where she gives it, so its links work only from an address her rules allow (point 14).
- `reminders` on an approval notifying by `webhook` only is refused when the config is validated, as `decideByEmail` is there.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/approval/request.ts` (`notifyVia`, `decideByEmail`)
- **Where a request is created and its approvers pinned**: `src/application/use-cases/automations/action-handlers/approval.ts` (`insertApprovalRequest`, `pinRequestApprovers`); the recipients are the accounts the pinned approvers name at that moment
- **Who may resolve, re-checked at the `POST`**: `src/domain/models/app/automations/actions/approval/approver-validation.ts` and `src/application/use-cases/automations/resolve-automation-approval.ts`, which the link's decision goes through so the `409` and the resume are the in-app answer's
- **The deadline**: the request row's `expires_at`, the same check that makes a late in-app answer `409` (`US-AUTOMATIONS-ACTIONS-APPROVAL`, `TIMEOUT-006`)
- **Who the link answers for**: the recipient's standing (enrolment held, network rules) is judged in `src/application/use-cases/automations/decide-approval-by-email.ts`, with the client address passed from `src/presentation/api/automations/approval-email-routes.ts`; the account gate (`src/presentation/api/middleware/account-gate.ts`) leaves the link's path to that judgement
- **Reminders**: the request row keeps `reminders_sent` and `last_reminded_at`; a sweep every minute, also reachable as `POST /api/internal/automations/remind-approvals` behind the internal scheduler token like the expiry sweep, sends what is due
- **Decision**: DEC-1372; reminders DEC-1401
