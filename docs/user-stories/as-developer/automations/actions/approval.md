# Action Type: Approval

> **Feature Area**: Automations - Approval Action
> **Schema**: `src/domain/models/app/automations/actions/approval/index.ts`

## US-AUTOMATIONS-ACTIONS-APPROVAL: Approval Action

**As a** developer,
**I want to** configure approval actions with the `request` operator,
**so that** automations can implement human-in-the-loop approval workflows with timeout and escalation.

### Overview

The approval action pauses automation execution and sends an approval request to designated approvers. The automation resumes only when the request is approved or rejected (or when the timeout expires). The `approvers` field specifies who can approve (e.g., `all-admins`, specific user IDs, or role-based groups). The `onTimeout` property controls behavior when the approval window expires: `approve`, `reject`, or `escalate`.

### Pause semantics (`waiting-approval`)

When an approval action runs, the automation **run pauses**: the run transitions to the non-terminal status `waiting-approval` and **no subsequent action in the same run executes** until the request is resolved. Pause is the default for every approval action — there is no opt-in flag (an unguarded destructive flow that forgot a gate would be a safety footgun). The pending row is persisted, the synchronous response returns `output.status: 'pending'`, and the run row carries `waiting-approval` instead of a terminal status.

Pause is observable when the automation declares actions AFTER the approval, for example a destructive teardown that must NOT run until an admin approves.

### Resolution & Resume

A paused run is resolved through a run-scoped endpoint pair (mirroring the existing `/runs/:id/cancel` and `/runs/:id/replay` endpoints, and the AI-agent approval surface `POST /api/agents/:name/approvals/:id/approve|reject`):

- `POST /api/automations/runs/:runId/approvals/:approvalId/approve` — marks the request row `approved`, **resumes** the paused run, executes the remaining actions, and finalises with the run's natural terminal status.
- `POST /api/automations/runs/:runId/approvals/:approvalId/reject` — marks the request row `rejected` and **terminates** the run (terminal status); the remaining actions never run.

### Who may resolve a request

Only an approver the request names can resolve it. `approvers` is read at resolution time, against the caller's session:

- **`all-admins`** — any account whose role carries the admin's write authority: the built-in `admin` role, or the app's top role. A read-only operator role (`admin-viewer`, the legacy `operator`, or a role declaring `dashboardTier: admin-viewer`) reaches the console but is not an approver.
- **A list** — each entry is either an email address, matched against the caller's email ignoring case, or a role name, matched against the caller's role. An entry may be a template (`{{trigger.data.managerEmail}}`); it is rendered once, when the request is created, and the rendered list is what resolution checks.
- **Omitted** — treated as `all-admins`, so a request that names nobody is never open to every signed-in account.

A caller who is not an approver is answered exactly as if the approval did not exist (`404 Approval not found`), so an approval id cannot be probed for whether it is real, and the run stays paused. A caller with no session is refused with `401`, the same answer the runs API gives. Resolving a request that is already resolved answers `409` with the status it already has, and does not resume or terminate the run a second time.

### Listing the pending requests

`GET /api/automations/approvals?status=pending` lists the requests the caller may resolve, one row per request with its `approvalId` and `runId`, so a page can show an approval inbox and post to the two endpoints above without the id travelling out of band. A `table` binds it through a system source; see `US-AUTOMATIONS-RUNS-API` for the response and `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE` for the page binding.

The approval-request row carries the paused run's `run_id`. See [DEC-037](../../../decisions.md) for the rationale (pause by default, and the resolution endpoints).

### Configuration

```yaml
automations:
  - name: refund-workflow
    trigger:
      type: webhook
    actions:
      - name: requireManagerApproval
        type: approval
        operator: request
        props:
          approvers: all-admins
          message: 'Approve refund of {{trigger.data.amount}}?'
          timeout: '24h'
          onTimeout: reject

  - name: large-order-approval
    trigger:
      type: record
      table: orders
      events: [create]
      condition:
        conditions:
          - field: '{{number record.total}}'
            operator: greaterThan
            value: 10000
    actions:
      - name: requestApproval
        type: approval
        operator: request
        props:
          approvers: all-admins
          message: 'Large order: ${{trigger.data.total}} from {{trigger.data.customerName}}'
          timeout: '48h'
          onTimeout: reject
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                                                                                               | Status |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-001          | Approval action sends approval request to specified approvers                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-002          | Approval action supports timeout with configurable onTimeout (approve/reject)                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-SQLITE-001   | Approval request persists a pending row under the SQLite engine (locks the dialect-resolved approval-request INSERT path)                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-001           | An approval action PAUSES the run: a subsequent action in the same run does NOT execute while the request is pending (run status `waiting-approval`)                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-002           | Approving the pending request via `POST /api/automations/runs/:runId/approvals/:approvalId/approve` RESUMES the run and executes the remaining actions                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-003           | Rejecting the pending request via `POST /api/automations/runs/:runId/approvals/:approvalId/reject` TERMINATES the run without executing the remaining actions                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-004           | The approval-request row carries the paused `run_id` so the resolution endpoint can locate and resume the correct run                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-003          | A signed-in member the request does not name cannot approve or reject it, and the run stays paused                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-004          | The member a request names by email approves it and the run resumes, running the actions after the approval                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-005          | A request for all admins is refused to a member and resolved by an admin, and only the admin's approval resumes the run                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-006          | An approver named by email is the account that held the address when the request was made: an account registered later with that address is not offered the request and cannot approve it, and the run stays paused                                     | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-007          | A request recorded before approvers were pinned to accounts cannot be approved through an address registered since: the address names nobody, and the roles the request names still resolve it                                                          | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-008          | An admin may resolve any request, including one that names nobody who can still answer it (an address-only request recorded before pinning, with no timeout), while a member it does not name stays refused with `404`                                  | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-009          | A read-only operator role is not an admin: it is offered no pending request and is answered `404` on one for all admins or on one only an admin can release, while an admin resolves both                                                               | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-010          | A message templated from a secret an earlier step answered or from a `$env` value is stored, listed by `GET /api/automations/approvals` and emailed with each value as `***`, as the run history shows it                                               | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-2 | A claimant cannot approve their own claim, the named manager can, and a request for all admins waits for an admin                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-3 | An account registered with the approver's address after the claim was filed cannot approve it                                                                                                                                                           | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-4 | An address registered after a request was recorded never approves it, whenever the request was recorded                                                                                                                                                 | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-5 | A request nobody named can still answer is released by an admin                                                                                                                                                                                         | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-REQUEST-REGRESSION-6 | A read-only operator never resolves a request, and an admin still does                                                                                                                                                                                  | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-005           | With `onReject: continue`, rejecting the request resumes the run past the approval, and a later step reads the step output's `decision` as `rejected`                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-006           | The approval step's output names the `decision` on approval too (`approved`), so one later step records either outcome                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION-2  | A manager approves one request and rejects another, and both outcomes are recorded                                                                                                                                                                      | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-007           | Cancelling a run that waits for approval rejects its request: the approver no longer finds it, and approving it later answers `409` and resumes nothing                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-REGRESSION-3  | Finance cancels a claim that waits on the manager, and the manager's late approval changes nothing                                                                                                                                                      | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-008           | A failure `continueOnError` tolerated before an approval (at the top level, inside a loop iteration, or inside a path) still ends the approved run `completed-with-errors`, as the same run would end without the pause                                 | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-009           | An approval nested in a path branch pauses once, and approving it resumes past the branch: the steps after it run once and the request is never asked again                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-010           | An approval two branches deep resumes the same way, and a rejection under `onReject: continue` resumes past it once with the decision recorded                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-011           | Once an approval is resolved, the run that paused is the run that ends: one run per trigger, moving from `waiting-approval` to its final status, whether the approval sits in a branch or at the top level                                              | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-RESUME-012           | A step after the approval reads an earlier step's output with the value it had before the pause, and a relationship of the trigger record reads the same value before and after the pause                                                               | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-001          | A request nobody answers before its `timeout` is rejected by the engine under `onTimeout: reject`: the request and its run end as a rejection does, and the actions after it never run                                                                  | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-002          | Under `onTimeout: approve`, an unanswered request is approved when its timeout passes and the run continues past it, exactly as after a person's approval                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-003          | A request still inside its timeout stays pending and its run paused while an expired request beside it is resolved, and it can still be answered                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-004          | A request whose timeout passed while the server was stopped is resolved when the server starts                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-005          | A running server resolves an expired request on its own within a minute, with no request from anyone                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-006          | An answer that arrives after the timeout is refused with `409` and the status the timeout decided, and the timeout's outcome stands                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-007          | The approval step's output in the run log carries `resolvedBy` (`timeout`, or `user` with the resolver's `resolverId`) beside `decision`                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-REGRESSION   | Claims nobody answers are closed by their timeout on demand, on schedule and at boot, and a late answer is refused                                                                                                                                      | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-008          | An approval whose `onTimeout` is `escalate` is refused when the config is validated, and the message names the step, says `onTimeout` must be `approve` or `reject`, and that `escalate` is not supported yet                                           | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-009          | An approval with a `timeout` and no `onTimeout` is refused when the config is validated, naming the step and the two values to add; one with neither still starts and its request waits indefinitely                                                    | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-010          | A `minimal` run ended while waiting for an answer keeps its row alone, whether it is rejected, its time runs out or it is cancelled                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-TIMEOUT-REGRESSION-2 | A timeout must decide approve or reject, and the app says so before it starts                                                                                                                                                                           | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-AUTH-001             | An approval inside a loop is refused when the config is validated in an app with no `auth`, with the same message a top-level approval earns; the same loop validates once `auth` is configured                                                         | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-AUTH-002             | An approval inside a branch of a `path`, or inside a loop inside a branch, is refused the same way without `auth`, and both validate once `auth` is configured                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-AUTH-REGRESSION      | An approval anywhere in an automation needs auth, and the app says so at validation                                                                                                                                                                     | [ ]    |
| APP-AUTOMATION-ACTION-APPROVAL-QUORUM-001           | With require all, an approval leaves the request waiting until every approver the request resolved has approved, and the last approval resumes the run once, its output counting the approvals                                                          | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-QUORUM-002           | With require majority, one rejection of three leaves the request waiting and a second rejects it, ending the run, while an approver repeating her answer is answered 200 and counted once and one changing it is refused with 409                       | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-QUORUM-003           | A request requiring more approvals than it resolved approvers fails its step naming require and the count, and validate refuses require beside custom options and a number outside 1 to 50                                                              | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-QUORUM-004           | When the two approvals that complete a quorum arrive at the same moment, both are counted and the run resumes exactly once                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-APPROVAL-QUORUM-005           | An account banned when a request is raised is not one of its approvers, and once an approver can no longer answer, a request that can no longer reach its count is rejected by the next answer or the timeout sweep, naming no approver as its resolver | ✅     |

### A rejection can be recorded (`-005`, `-006`)

A rejection — or a timeout resolved as one — runs no later step by default (`-003`). `props.onReject` chooses: `stop`, the default, ends the run; `continue` resumes it past the approval exactly as an approval does, and the step's output carries `decision` (`approved` or `rejected`) either way (DEC-188). A timeout resolved by `onTimeout: reject` is a rejection and follows the same key.

### A timeout is enforced (`TIMEOUT-001` … `-007`)

The engine resolves a pending request once its deadline has passed, with the declared `onTimeout` outcome, and the run continues or ends exactly as it would after a person's decision (`onReject` included).

- **When.** Every minute on a running server, and once at start-up for a request that expired while the server was stopped. The timeout grammar's smallest unit is a minute, so a one-minute sweep keeps an outcome less than one unit late. The deadline, not the sweep, decides: an answer posted after the deadline is refused with `409` and the status the timeout decided, even before the sweep has run.
- **What a later step reads.** The step's output keeps `decision` (`approved` or `rejected`) and `resolvedBy`: `timeout`, or `user` with `resolverId`, the account that answered. A branch tells "nobody answered" from "finance said no" by `{{<step>.result.resolvedBy}}` (`APP-AUTOMATION-ACTION-PATH-BRANCH-006`).
- **What a timeout may decide.** `approve` or `reject`, nothing else (`TIMEOUT-008`, `-009`, DEC-223 point 4). `onTimeout: escalate`, and a `timeout` with no `onTimeout`, are refused when the config is validated, and the message says what to write instead. An approval with neither `timeout` nor `onTimeout` waits indefinitely, which is the one way to ask for that.

The sweep also answers on demand through `POST /api/internal/automations/expire-approvals`, gated by the internal scheduler token like the other internal scheduler routes (404 without it), answering `{ expired: [approvalId] }` — that is how the specs run it deterministically.

### An admin can always release a request (`-008`)

An admin — a role with write authority, never a read-only operator tier (`-009`) — resolves any request, and sees it in `GET /api/automations/approvals?status=pending`: the operator's way out of a run nobody else can release, such as a request that names addresses only and carries no timeout. A member the request does not name is answered `404`.

### An admin is a role with write authority (`-009`)

Resolving a request resumes a run that writes, so the admin it needs is the one with write authority — `isAdminEquivalent`, the built-in `admin` or the app's top role — for `all-admins` and for the release override alike. A read-only operator role (`admin-viewer`, the legacy `operator` alias, any role declaring `dashboardTier: 'admin-viewer'`) is answered `404` and offered nothing, exactly as a member is. `admin-editor` resolves through the same predicate only where the app makes it admin-equivalent; its console tier alone does not make it an approver.

### The message is masked as the run history is (`REQUEST-010`)

An approval's message is shown to the people it names (the approvals list, the email Sovrium sends them) and kept on the request row, so it follows the masking the run history applies to the step that raised it: a secret an earlier step answered (a sign-in client's secret), a declared `$env` value, a literal connection secret, and every write-only value the run read, was handed or got back from a run it called, each replaced by `***` before the request is stored. The step record and the request mask the same values. An author who means a person to see a value sends it with an explicit email or notification step, which delivers what it is given. The run's last output, the synchronous answer to the caller, is not a record and keeps the values the run produced on purpose (a minted client secret is answered to the machine that asked for it).

### An approval resumes once, in the run that paused (`RESUME-009` … `-012`)

Branching on who decides is the ordinary shape of an approval policy: a refund within the threshold
goes to operations, a larger one to an admin, each branch holding its own approval.

An approval resumes exactly once, wherever it sits (DEC-1290, DEC-1291) (the top level, a branch, a
branch inside a branch). The run that paused is the run that goes on and ends, moving from
`waiting-approval` to its final status, so the run history holds one run per trigger. The steps
after the approval run once; the request is decided once and never asked again; a rejection under
`onReject: continue` resumes the same way. A step after the pause reads the outputs of the steps
before it, and the trigger data, with the values they had before the pause.

### A tolerated failure survives the approval (`RESUME-008`)

A run that goes past a failure marked `continueOnError` ends `completed-with-errors`, so an operator scanning the run history sees that something went wrong. The approved work keeps the earlier failures' verdict at any depth — a top-level step, a step inside a loop iteration, a step inside a path — so the run's status does not depend on whether someone had to approve it (DEC-425).

### An approval needs auth wherever it sits (`AUTH-001`, `-002`)

An approval waits for a person, and a person answers it signed in, so an app with an approval step
and no `auth` block is refused. The rule reads every step the run can reach, inside a loop or a
branch too, as the timeout checks do.

### Several approvers must agree (`QUORUM-001` … `-004`)

A request can ask several approvers and require all of them or a majority, as Jotform's approval element does. `require` counts the answers (DEC-1446):

| `require`          | Approved when                   | Rejected when                                       |
| ------------------ | ------------------------------- | --------------------------------------------------- |
| `any` (default)    | the first answer is an approval | the first answer is a rejection                     |
| `all`              | every approver has approved     | one approver rejects                                |
| `majority`         | more than half have approved    | half or more have rejected                          |
| a number _n_, 1–50 | _n_ have approved               | fewer than _n_ approvers are left who could approve |

- **Who counts.** The approvers are the accounts the request resolved when it was raised, the same ones its email goes to (listed addresses, then each listed role's holders, then the admins, oldest account first), at most 50, leaving out any account banned then. Where an approver answers from (network, allowed domains) is judged when she answers. Someone who gains the role later does not count. `required` is fixed when the request is raised: with `all` it is the number of approvers then.
- **An approver who leaves.** An approver who can no longer answer while the request waits (her role lost, banned, erased) leaves the count the request can reach; the answers she gave stay counted. The request is judged again on every answer and by the timeout sweep (DEC-1452 point 12): once it can no longer reach its count, it is rejected, its output reading `resolvedBy: quorum` with no `resolverId`, and the run ends as a rejection ends it. A request requiring `all` is therefore rejected as soon as one of its approvers leaves without having approved.
- **One answer each.** An approver's first answer is counted. Answering the same again is answered `200` with the request's current status (`pending`, `approved` or `rejected`) and changes nothing; answering differently is answered `409` and changes nothing (DEC-1452 point 15). An answer from the approval email's link counts as that recipient's.
- **Too few to reach it.** A request whose `require` is more than the approvers it resolved fails its step at once, naming `require`, its value and how many approvers it found; no request waits.
- **Decided once.** When the answer that reaches the count, or makes it unreachable, arrives at the same moment as another, both are counted and the run resumes exactly once.
- **What a later step reads.** The output keeps `decision` and adds `approvals`, `rejections` and `required`. `resolvedBy` reads `user` and `resolverId` the account whose answer decided it.
- **A timeout decides the whole request**, whatever was counted. **An admin's release** (`-008`) decides the whole request at once: a stuck committee must stay releasable. An admin who is one of the request's approvers answers as one of them, one vote; only an admin outside them releases it (DEC-1452 point 13).
- **Unit contract** (the quorum service): for each `require` and each mix of approvals, rejections and approvers who left, the verdict is `approved`, `rejected` or `pending` as the table above says, with "fewer than _n_ approvers left who could approve" counting only approvers who can still answer and have not answered.
- **Only the default options.** `validate` refuses `require` other than `any` beside custom `options`, whose values are not approvals and rejections to count.

### Implementation References

- **What a timeout may decide** (`TIMEOUT-008`, `-009`, DEC-223 point 4): `src/domain/models/app/automations/actions/approval/request.ts` refuses both when the action decodes, with these messages: « `onTimeout` must be `approve` or `reject`; `escalate` is not supported yet » and « `timeout` needs `onTimeout: approve` or `onTimeout: reject` », each prefixed with where it is (the automation and the step name). The sweep leaves a stored request that carries `escalate` pending. `onTimeout` without `timeout` is inert.

- **Schema**: `src/domain/models/app/automations/actions/approval/request.ts`
- **Index**: `src/domain/models/app/automations/actions/approval/index.ts`
- **Run engine (pause/resume)**: `src/application/use-cases/automations/run-automation.ts`, `src/application/use-cases/automations/run/types.ts` (`waiting-approval` non-terminal engine status), `src/application/use-cases/automations/action-handlers/approval.ts` (writes `run_id`)
- **Resolution endpoints**: `src/presentation/api/automations/routes.ts` (`POST /api/automations/runs/:runId/approvals/:approvalId/approve|reject`)
- **Approver gate**: `src/domain/models/app/automations/actions/approval/approver-validation.ts` (`isNamedApprover`), `src/application/use-cases/automations/resolve-automation-approval.ts` (checks the caller against the request's persisted `approvers` before its status), `src/presentation/api/automations/runs-handlers.ts` (`handleResolveApproval` resolves the caller; no session → 401), `src/application/use-cases/automations/action-handlers/approval.ts` (persists the rendered `approvers`)
- **Timeout sweep**: `src/infrastructure/scheduling/` (a per-minute job), the boot step in `src/application/use-cases/server/start-server.ts`, the internal route beside `src/presentation/api/automations/notification-trigger-routes.ts`
- **E2E Spec**: `specs/automations/actions/approval.spec.ts`
- **Admin override and write authority** (`-008`, `-009`): `src/domain/models/app/automations/actions/approval/approver-validation.ts`, read by the resolve gate (`resolve-automation-approval.ts`) and the pending list (`list-automation-approvals.ts`)
