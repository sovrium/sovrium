# Human-in-the-Loop Approval

> **Feature Area**: AI Agents - Approval Workflows
> **Schema**: `src/domain/models/app/agents/approval.ts`
> **Decision**: DEC-2084, DEC-2086

## US-AI-AGENTS-APPROVAL: Configure Approval Workflows for Agent Actions

**As a** developer,
**I want to** require human approval before agents execute sensitive actions,
**so that** critical operations have a safety check before irreversible changes are made.

### Configuration

```yaml
agents:
  - name: support-agent
    role: member
    systemPrompt: 'You are a customer support agent.'
    tools:
      tables: [tickets, customers]
      actions: [record.read, record.update, record.delete, email.send]
    approval:
      mode: selective # none | all | selective
      required: [record.delete, email.send]
      timeout: 3600 # seconds (1 hour)
      escalation:
        after: 1800 # seconds (30 minutes)
        to: admin # role to escalate to

  - name: data-cleanup-bot
    role: admin
    systemPrompt: 'You archive records past retention period.'
    tools:
      tables: [audit_log]
      actions: [record.read, record.delete]
    approval:
      mode: all # ALL actions require approval
      timeout: 7200 # 2 hours
      escalation:
        after: 3600
        to: admin

  - name: report-generator
    role: viewer
    systemPrompt: 'You generate reports.'
    tools:
      tables: [orders]
      actions: [record.read]
    approval:
      mode: none # no approval needed (read-only agent)
```

### Approval Schema

| Field              | Type     | Required | Default | Description                                                 |
| ------------------ | -------- | -------- | ------- | ----------------------------------------------------------- |
| `mode`             | string   | No       | `none`  | `none`, `all`, or `selective`                               |
| `required`         | string[] | No\*     | `[]`    | Actions requiring approval (\*required when mode=selective) |
| `timeout`          | number   | No       | `3600`  | Seconds before pending approval expires                     |
| `escalation.after` | number   | No       | --      | Seconds before escalation triggers                          |
| `escalation.to`    | string   | No       | --      | Role to escalate to (must exist in auth.roles)              |

### Approval Modes

| Mode        | Behavior                                                        |
| ----------- | --------------------------------------------------------------- |
| `none`      | No approval required; agent executes immediately                |
| `all`       | Every action requires human approval before execution           |
| `selective` | Only actions listed in `required` need approval; others execute |

### Approval Lifecycle

```
Agent requests action (e.g., record.delete on tickets)
    │
    ▼
Is approval required for this action?
    │
    ├── NO  --> Execute immediately
    │
    └── YES --> Create pending approval request
                    │
                    ├── Approved by human  --> Execute action
                    ├── Rejected by human  --> Cancel, notify agent
                    └── Timeout reached    --> Cancel or escalate
                            │
                            ├── No escalation config  --> Cancel
                            └── Escalation configured --> Notify escalation role
```

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                                                                                                                 | Status |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-AGENT-APPROVAL-001 | `mode: none` allows all agent actions without approval                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-AI-AGENT-APPROVAL-002 | `mode: all` blocks all agent actions until approved by a human user                                                                                                                                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-APPROVAL-003 | `mode: selective` blocks only actions listed in `required`                                                                                                                                                                                                                                                                                                | ✅     |
| APP-AI-AGENT-APPROVAL-004 | `mode: selective` without `required` causes validation error                                                                                                                                                                                                                                                                                              | ✅     |
| APP-AI-AGENT-APPROVAL-005 | `required` actions must be a subset of `capabilities.actions`                                                                                                                                                                                                                                                                                             | ✅     |
| APP-AI-AGENT-APPROVAL-006 | Pending approval expires after `timeout` seconds                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-AI-AGENT-APPROVAL-007 | Expired approval cancels the action and notifies the agent context                                                                                                                                                                                                                                                                                        | ✅     |
| APP-AI-AGENT-APPROVAL-008 | `escalation.after` triggers notification to `escalation.to` role                                                                                                                                                                                                                                                                                          | ✅     |
| APP-AI-AGENT-APPROVAL-009 | `escalation.to` must reference a role defined in `auth.roles`                                                                                                                                                                                                                                                                                             | ✅     |
| APP-AI-AGENT-APPROVAL-010 | `escalation.after` must be less than `timeout`                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AI-AGENT-APPROVAL-011 | Approved action executes with the agent's identity (not the approver's)                                                                                                                                                                                                                                                                                   | ✅     |
| APP-AI-AGENT-APPROVAL-012 | Approval and rejection are logged in activity monitoring with approver identity                                                                                                                                                                                                                                                                           | ✅     |
| APP-AI-AGENT-APPROVAL-013 | Only users with equal or higher role level than the agent's role can approve/reject                                                                                                                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-APPROVAL-014 | Pending approvals are queryable via API: `GET /api/agents/{name}/approvals?status=pending`                                                                                                                                                                                                                                                                | ✅     |
| APP-AI-AGENT-APPROVAL-015 | `timeout` defaults to 3600 seconds (1 hour) when not specified                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AI-AGENT-APPROVAL-016 | A caller outside the agent's trigger list who lists or reads its approvals gets the answer an undeclared agent gets                                                                                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-APPROVAL-017 | A caller outside the agent's trigger list, signed in or not, who approves or rejects one of its approvals gets the answer an undeclared agent gets, whether the approval id is real or not, and the approval stays pending                                                                                                                                | ✅     |
| APP-AI-AGENT-APPROVAL-018 | A caller inside the trigger list whose role level is below the agent's role sees the pending approval but is refused the decision with 404                                                                                                                                                                                                                | ✅     |
| APP-AI-AGENT-APPROVAL-019 | An admin the trigger list does not name still lists, reads and decides on the agent's approvals                                                                                                                                                                                                                                                           | ✅     |
| APP-AI-AGENT-APPROVAL-020 | An agent's email in a chat waits for approval though its `approval` is undeclared; the person who asked cannot approve it herself, and an admin's approval sends it from the app's configured sender with no blind copy                                                                                                                                   | ✅     |
| APP-AI-AGENT-APPROVAL-021 | The person who asked may reject her own held email in a chat, and nothing is sent                                                                                                                                                                                                                                                                         | ✅     |
| APP-AI-AGENT-APPROVAL-022 | An agent's HTTP request in a chat waits for approval though its `approval` is undeclared, and nothing reaches the address until someone else approves it                                                                                                                                                                                                  | ✅     |
| APP-AI-AGENT-APPROVAL-023 | An admin chatting with an agent may approve her own held email, which then goes from the app's configured sender with no blind copy                                                                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-APPROVAL-024 | An admin approves a write held by an agent no person can address, run by an automation: the write runs once as the agent, and the approval reads approved and executed                                                                                                                                                                                    | ✅     |
| APP-AI-AGENT-APPROVAL-025 | An admin rejects a write held by an agent no person can address: nothing is written, and the approval reads rejected                                                                                                                                                                                                                                      | ✅     |
| APP-AI-AGENT-APPROVAL-026 | Anyone but an admin who lists, reads, approves or rejects the approvals of an agent no person can address gets the answer an undeclared agent gets, and the approval stays pending                                                                                                                                                                        | ✅     |
| APP-AI-AGENT-APPROVAL-027 | Approving a call held by the execute endpoint runs it from what the request stores, and the answer says it succeeded                                                                                                                                                                                                                                      | ✅     |
| APP-AI-AGENT-APPROVAL-028 | An approved call that fails is reported as failed with a reason safe to show, never as executed                                                                                                                                                                                                                                                           | ✅     |
| APP-AI-AGENT-APPROVAL-029 | A request an automation's agent left pending survives a restart, and approving it afterwards runs the held call once                                                                                                                                                                                                                                      | ✅     |
| APP-AI-AGENT-APPROVAL-030 | Approving a request whose agent is now disabled runs nothing, answers not-run and closes the request                                                                                                                                                                                                                                                      | ✅     |
| APP-AI-AGENT-APPROVAL-031 | An approved call asked for through the execute endpoint runs with the table and field permissions of the person who asked, so an admin approving it writes nothing that person may not write                                                                                                                                                              | ✅     |
| APP-AI-AGENT-APPROVAL-032 | The person who asked for a held call through the execute endpoint cannot approve it herself unless she is an admin; she may reject it, and someone else may approve it                                                                                                                                                                                    | ✅     |
| APP-AI-AGENT-APPROVAL-033 | A call held in someone's chat is listed, read and decided only by the person who asked and by admins; another member is answered as for an approval that does not exist, and the call stays pending                                                                                                                                                       | ✅     |
| APP-AI-AGENT-APPROVAL-034 | A run of an automation that keeps no history stays listed, without data or steps, while its agent's call waits for approval; the daily run sweep removes it once the call is answered                                                                                                                                                                     | ✅     |
| APP-AI-AGENT-APPROVAL-035 | A run recorded in full whose held call was answered stays whole after its automation stops keeping history and the daily run sweep passes                                                                                                                                                                                                                 | ✅     |
| APP-AI-AGENT-APPROVAL-036 | A held call whose run has left the history is answered as an approval that does not exist, and its action never runs                                                                                                                                                                                                                                      | ✅     |
| APP-AI-AGENT-APPROVAL-037 | A password, a write-only field and the credential of a request read `***` wherever an agent's call is shown: in the chat, held, run at once or made once an approval or an answer lets the turn go on, and at the agent's approvals, waiting or decided; the rest of the call is shown                                                                    | ✅     |
| APP-AI-AGENT-APPROVAL-038 | A request keeps the password, the write-only field or the credential of its call while it waits and no longer: approved, rejected or expired, it holds `***` instead, and a server that starts clears it from the requests it finds closed                                                                                                                | ✅     |
| APP-AI-AGENT-APPROVAL-039 | An account an agent waited to open signs in with the password chosen for it, approved before or after a restart, and a second approval opens nothing                                                                                                                                                                                                      | ✅     |
| APP-AI-AGENT-APPROVAL-040 | An account an agent waits to open, a role it waits to give, a ban and its lifting are approved by an administrator alone, whatever the agent's role; anyone else who may decide is answered 403 and may only reject                                                                                                                                       | ✅     |
| APP-AI-AGENT-APPROVAL-041 | When the account of the person who asked for a call, in a chat or at `/execute`, is erased or removed by an administrator, the call that still waits is emptied and closed as rejected: it reads rejected with no arguments, approving it is answered 409, and nothing runs, after a restart either, even when the agent may do what the person could not | ✅     |
| APP-AI-AGENT-APPROVAL-042 | The account of an administrator an agent waits to open stays closed to a member: they read no password for it, cannot approve it and sign in to nothing, until an administrator approves it                                                                                                                                                               | ✅     |
| APP-AI-AGENT-APPROVAL-043 | An act on an account asked at `/execute` is refused with `400`, naming the action, and nothing is held or kept; a request found kept there is read without its password and cleared once decided                                                                                                                                                          | ✅     |
| APP-AI-AGENT-APPROVAL-044 | A waiting call asked in a chat or at `/execute` whose asker is no longer known, or that does not say where it came from, reads rejected with no arguments, is answered 409 on approval and never runs, before or after a restart; the calls of a present person, an automation and a visitor's chat still run                                             | ✅     |
| APP-AI-AGENT-APPROVAL-045 | A visitor who is not signed in and asks at `/execute` for an action that would wait for approval is answered `401` and nothing is held; a member who asks the same is told it waits                                                                                                                                                                       | ✅     |
| APP-AI-AGENT-APPROVAL-046 | A decision the database could not write decides nothing: the call goes on waiting and does not run, whoever approved or rejected it is answered `503` and told to try again, and the next approval runs it once                                                                                                                                           | ✅     |
| APP-AI-AGENT-APPROVAL-047 | A call an agent asks to have approved for a person whose account went while the agent was at work waits for nobody: no request of hers is left to decide and nothing of it runs, while the same call for a person who is there waits                                                                                                                      | ✅     |

### Who Sees and Decides an Approval

A pending approval carries the action the agent queued — the table, the
record and the values it is about to write, its secrets aside (`-037`) — so it
is visible only to the callers who may reach the agent:

| Caller                                                           | List, read                 | Approve, reject            |
| ---------------------------------------------------------------- | -------------------------- | -------------------------- |
| An admin (or the app's top role)                                 | yes                        | yes                        |
| In `permissions.trigger`, role level at least the agent's `role` | yes                        | yes                        |
| In `permissions.trigger`, role level below the agent's `role`    | yes                        | no — `404`                 |
| Signed in, not in `permissions.trigger`                          | `404`, as an unknown agent | `404`, as an unknown agent |
| No session (unless the trigger list is `all`)                    | `404`, as an unknown agent | `404`, as an unknown agent |

An agent whose `permissions.trigger` is `'none'` can be reached by no person:
only automation `ai/agent` steps and its own schedule run it. Its approvals
are still decided by people, but by admins only (and the app's top role),
on the same routes; every other caller gets `404`, as for an unknown agent
(`-024` to `-026`).

An `auth.*` call is approved by an administrator alone, whatever the agent's
role: the callers of the table who may otherwise decide may reject it, and are
answered `403` when they approve it (`-040`).

`permissions.trigger` left undeclared means any signed-in caller. The
trigger list is checked before the approval id is looked up, so a caller
outside it cannot tell a real approval id from a made-up one, nor a declared
agent from an undeclared one. A decision still needs a session even on an
agent whose trigger list is `all`.

### Actions That Leave the App Wait for Someone Else in a Chat (`-020` to `-023`)

In a turn that answers a person, the person chooses what the model is asked, so she would otherwise choose the recipients of an email sent through the operator's mailer, or the address an HTTP request reaches. In a chat, an agent's `email.send`, `http.request`, `file.upload` and `file.delete` therefore always wait for approval, whatever `approval` declares. The person who asked may reject her own held call, but only someone else may approve it, on the agent approvals API with the usual rule (in the trigger list, role level at least the agent's), unless she is an admin: her own approval answers `403` on the chat approval route and on the agent approvals API, and the approval stays pending. Reads, `state.*`, `ai.*` and record actions are not in this set ([record-mutations.md](../chat/record-mutations.md) covers record writes in a chat). An agent's email never goes from an address the model chose and never carries a blind copy, on any surface: the model's `from` and `bcc` are dropped, so it goes from the server's configured sender under the app's name. An agent run by an automation or its schedule keeps to its own `approval` rule: [tools.md](tools.md) `APP-AI-AGENT-TOOLS-017` and `-018` hold that its HTTP request and its email go out with no approval.

### Approvals of an Agent No Person Can Address (`-024` to `-026`)

An agent declared with `permissions.trigger: 'none'` runs only from automation `ai/agent` steps and its own schedule, so no person chooses what it is asked. Its `approval` rule still holds a call for a human, and the step that ran it completes with the request's id in `pendingApprovals`. An admin decides it on the agent approvals API: approved, the held call runs through the agent's gates and its result is recorded on the approval (`approved`, `actionExecuted`, `executedAs` the agent); rejected, nothing runs and the approval reads `rejected`; with no decision, it expires after its `timeout`, as every approval does. Only the decision opens: no person may chat with the agent, call it through `/execute`, or trigger its schedule.

### What a Held Call Shows and Keeps (`-037` to `-039`, `-041`, `-044`, `-045`)

The person deciding reads the call as the agent wrote it, with `***` in place of a value the decision does not need: the password of an account to open, a field its table declares `writeOnly`, the credential headers of a web request. The key stays, so she knows a value was set; the three stars tell neither the value nor its length. The chat shows the call the same way, whether it waits, runs at once or is made when an approval or an answer lets the turn go on. The approved call runs with the real value, after a restart too: the waiting request keeps it in the database until it is approved, rejected or expired, and `***` takes its place then. When the account of the person who asked is erased, a call of theirs that still waits is emptied and closed as rejected: nobody can approve it any more.

A waiting call asked in a chat or at `/execute` whose asker is no longer known, or that does not say where it came from, ends the same way, before and after a restart (`-044`, DEC-2084 point 4). The calls an automation, a schedule or an incoming email raised rightly have no asker and still run; so does the call of a visitor's chat, which is marked as a visitor's when it is held. At `/execute`, a visitor who is not signed in is answered `401` when the call would wait, and nothing is held (`-045`).

`POST /api/agents/{name}/execute` takes an action on a record: an `auth.*` action is refused there (`-043`).

After a restart, the chat that asked for a call no longer waits for it: deciding it there answers `404`, since the paused turn lived in the server that stopped. The request itself is not lost. It is still listed at the agent's approvals, and is decided there (`-029`, `-039`).

### An Act on Somebody's Account Is Approved by an Administrator (`-040`, `-042`)

Opening an account, giving a role, banning and lifting a ban are approved by an administrator, whatever the agent's role and whoever asked: in the chat and on the agent approvals API, the only two places that decide a call an agent holds. Anyone else who may decide on the agent's calls may still reject it. The agent's other calls keep the usual rule.

### Implementation References

- **Schema**: `src/domain/models/app/agents/approval.ts`
