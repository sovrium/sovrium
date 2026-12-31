# Runs API & Monitoring

> **Feature Area**: Automations - Runs API
> **Schema**: `src/domain/models/app/automations/`
> **API Routes**: `GET /api/automations/runs`, `GET /api/automations/runs/:id`, `POST /api/automations/runs/:id/replay`, `POST /api/automations/runs/:id/cancel`, `POST /api/automations/runs/:runId/approvals/:approvalId/{approve,reject}`, `GET /api/automations/approvals`

## US-AUTOMATIONS-RUNS-API: Runs API & Monitoring

**As a** developer,
**I want to** monitor automation executions via a REST API,
**so that** I can track workflow status, debug failures, and replay runs.

### API Endpoints

```
GET  /api/automations/runs           # List runs (paginated, filterable)
GET  /api/automations/runs/:id       # Run detail with step results
POST /api/automations/runs/:id/replay  # Replay a run (from failure point)
POST /api/automations/runs/:id/cancel  # Cancel a pending/running run
POST /api/automations/runs/:runId/approvals/:approvalId/approve  # Resolve a paused approval (named approvers only)
POST /api/automations/runs/:runId/approvals/:approvalId/reject
GET  /api/automations/approvals?status=pending  # The approval requests the caller may resolve
```

### Approvals

A run paused on an `approval` step is resolved by one of the two `POST …/approvals/:approvalId/{approve,reject}` endpoints, and only by an approver the request names (see `US-AUTOMATIONS-ACTIONS-APPROVAL`). The endpoint's answers:

| Caller                                   | Answer                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A named approver, request still pending  | `200 { success: true, runId, approvalId, status: 'approved' \| 'rejected' }`                     |
| Signed in, but not a named approver      | `404 { success: false, message: 'Approval not found' }` — the answer an unknown approval id gets |
| No session                               | `401`, as for every runs endpoint                                                                |
| A named approver, request already closed | `409 { success: false, message, status }` naming the status it already has                       |

`GET /api/automations/approvals` lists the requests the caller may resolve — nobody else's — so a page can draw an inbox with an Approve and a Reject button per row. `status` is `pending` (the default), `approved` or `rejected`. Each row:

```json
// GET /api/automations/approvals?status=pending
{
  "approvals": [
    {
      "approvalId": "7d3f1c2e-8a41-4b7e-9c55-0f2d6a1b9e10",
      "runId": "550e8400-e29b-41d4-a716-446655440000",
      "automationName": "manager-sign-off",
      "status": "pending",
      "message": "Approve the claim Client dinner in Lyon for 184.50 EUR?",
      "approvers": ["alice@expenses.test"],
      "requestedAt": "2026-09-26T09:12:04Z",
      "expiresAt": "2026-09-29T09:12:04Z",
      "resolvedAt": null
    }
  ]
}
```

A run's detail carries the same `approvalId` while it waits (`null` when the run has no approval step), so a run page can resolve it too.

### Who may read a run

A run carries what started it — a webhook's body, a form's answers, the record a button was pressed on — and every step's output, so it is read, replayed and cancelled only by:

| Caller                                                                     | Reads, replays and cancels                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| An admin-equivalent role                                                   | every run                                                     |
| The person who started the run by hand (a manual trigger, a record button) | that run                                                      |
| An approver a request on the run names                                     | that run, under the rule the approval endpoints already apply |
| Anyone else signed in                                                      | nothing: `404`, the answer an unknown run id gets             |
| No session                                                                 | nothing: `401`                                                |

The lists (`GET /api/automations/runs`, `GET /api/automations/:name/runs`) hold only the runs the caller may read, and `pagination.total` counts only those. A run no person started — a webhook, a schedule, a record event — is read by an admin-equivalent role alone. A signed-in form submitter is recorded as the run's actor (see Run Attribution) but did not start it by hand, and does not read it. The console's runs pages read through `/api/admin/automations/*`, which an operator reaches already.

A caller with no session reads, cancels and replays nothing; a signed-in caller replays only a run she may read (DEC-253).

What a reader is shown of a run is not what the run read. A run keeps every person's address whole, so its templates can mail them. A reader who is not an admin-equivalent sees each address masked — first character and domain, as the user picker shows it (`l•••@example.com`) — wherever a run puts a person: a record step's expanded `user` field, the person a record trigger expanded, a comment's author (`-037`), and the addresses a comment trigger carries as plain text (`-038`). The only exception is the trigger input a member typed herself, in a run she started by hand. An admin-equivalent reads everything whole.

### Run Statuses

| Status      | Meaning                                                         |
| ----------- | --------------------------------------------------------------- |
| `pending`   | Queued, waiting to execute                                      |
| `running`   | Currently executing                                             |
| `completed` | All actions succeeded                                           |
| `failed`    | An action errored (triggers platform notification + auto-retry) |
| `skipped`   | Intentionally stopped by a filter action (not an error)         |
| `cancelled` | Manually cancelled via API                                      |
| `retrying`  | Auto-retrying after failure                                     |

### Step Statuses

| Status      | Meaning                                          |
| ----------- | ------------------------------------------------ |
| `pending`   | Not yet executed                                 |
| `running`   | Currently executing                              |
| `completed` | Succeeded                                        |
| `failed`    | Errored                                          |
| `skipped`   | Skipped (during replay or by filter)             |
| `filtered`  | Intentionally stopped by filter action condition |

### Replay Behavior

Replay re-executes a run with smart step skipping:

1. Steps that **succeeded** in the original run are **skipped**
2. Execution resumes from the **first failed step**
3. Optional `fromStep` parameter allows specifying a different restart point
4. Optional `triggerData` override allows testing with different input

### Example Responses

```json
// GET /api/automations/runs?status=failed&automationName=welcome-email
{
  "runs": [
    {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "automationName": "welcome-email",
      "status": "failed",
      "triggerType": "auth",
      "triggerData": { "user": { "email": "john@example.com" } },
      "startedAt": "2026-03-31T10:00:00Z",
      "completedAt": "2026-03-31T10:00:02Z",
      "durationMs": 2340,
      "attempt": 1,
      "error": "SMTP connection refused"
    }
  ],
  "pagination": { "total": 1, "page": 1, "pageSize": 20, "totalPages": 1 }
}

// POST /api/automations/runs/550e.../replay
// Body: { "fromStep": "sendEmail" }
{
  "runId": "660f9500-f30c-52e5-b827-557766550001",
  "status": "accepted"
}
```

### Run Attribution

Every run row records WHO caused it, in `system.automation_runs.triggered_by_user_id`:

| Trigger                                  | `triggered_by_user_id`    |
| ---------------------------------------- | ------------------------- |
| Record button pressed                    | the pressing user's id    |
| Manual trigger                           | the invoking user's id    |
| Form submission by a signed-in submitter | the submitter's id        |
| Form submission by an anonymous visitor  | `NULL`                    |
| Cron / scheduled                         | `NULL`                    |
| `automation:call` from another run       | inherited from the caller |

"No actor" is SQL `NULL`, never the empty string and never a `'system'`
sentinel, so `WHERE triggered_by_user_id IS NULL` is the whole of the
system-initiated predicate. The column is nullable and references
`auth.user(id)` `ON DELETE SET NULL` — the same GDPR posture as
`audit_log.actor_id`: erasing a user sheds the identifier while the run history
survives.

The replay of a run started by hand is started by the same person, who reads it (`API-AUTOMATION-RUNS-032`).

### How long run history is kept (`-039` to `-042`)

Every run writes one row, plus one row per step with its input and output, so an automation started by a busy webhook grows its history fast. Two levers bound it, on two owners:

- **`SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS`** (operator, environment). A whole number of days. Once a day, at 03:45 in the operator timezone, every run that ENDED and was created more than that many days ago is deleted with its steps. A run still queued, running, waiting for an approval or waiting on a delay is never deleted, whatever its age (n8n's rule for waiting executions). An approved run resumes as a second run row and its paused parent keeps `waiting-approval`; a parent whose approval request was resolved counts as ended, or approved runs would never age out. Unset, the window is ninety days: run history is bounded by default, because every call to a public webhook keeps a row, and an instance left on its defaults must not grow without end. An operator who needs history kept for good sets the largest window, `36500` (a century). Anything but a whole number from 1 to 36500 refuses to start the server, naming the variable and the value. `POST /api/internal/automations/prune-runs` runs the sweep on demand for tests, behind the internal scheduler token.
- **`history: 'full' | 'minimal'` on a trigger** (author, schema; default `full`). A run a `minimal` trigger started keeps, once it ends, only its row: status, trigger name, actor, timings and error. Its trigger data is not kept and it keeps no step rows. While it waits on an approval or a delay it keeps what it needs to resume, and drops it when it ends — on the paused parent and on the run that resumed it alike. Replaying such a run with no new `triggerData` is refused with `409`: there is nothing to replay. Once it ends it also keeps none of the record references it indexed for an account erasure (the records it read, by id), so a routine schedule that lists many records grows its history by one small row per run; a run still waiting keeps its references, so an erasure still finds and cancels it. A run that another run called and waited for hands its references to that caller before dropping them: the caller kept what the called run returned, so an erasure must still find the caller. On a trigger rather than on the automation because one automation may have a busy webhook and a manual trigger whose runs are worth reading in full.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                              | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTOMATION-RUNS-001                  | GET /api/automations/runs lists runs with pagination                                                                                                                                                                                                                   | ✅     |
| API-AUTOMATION-RUNS-002                  | GET /api/automations/runs/:id returns run detail with step results                                                                                                                                                                                                     | ✅     |
| API-AUTOMATION-RUNS-003                  | Runs track all 7 statuses including skipped                                                                                                                                                                                                                            | ✅     |
| API-AUTOMATION-RUNS-004                  | Steps track filtered status for filter-terminated steps                                                                                                                                                                                                                | ✅     |
| API-AUTOMATION-RUNS-005                  | POST /api/automations/runs/:id/replay replays from failure point                                                                                                                                                                                                       | ✅     |
| API-AUTOMATION-RUNS-006                  | Replay supports optional fromStep parameter                                                                                                                                                                                                                            | ✅     |
| API-AUTOMATION-RUNS-007                  | POST /api/automations/runs/:id/cancel cancels a run                                                                                                                                                                                                                    | ✅     |
| API-AUTOMATION-RUNS-008                  | Runs filterable by automation name and status                                                                                                                                                                                                                          | ✅     |
| API-AUTOMATION-RUNS-009                  | Run history persisted in database                                                                                                                                                                                                                                      | ✅     |
| API-AUTOMATION-RUNS-010                  | Failed runs auto-retry based on retry config                                                                                                                                                                                                                           | ✅     |
| API-AUTOMATION-RUNS-012                  | Trigger data and step outputs stored per run                                                                                                                                                                                                                           | ✅     |
| API-AUTOMATION-RUNS-013                  | A record-button run records the pressing user as the run actor                                                                                                                                                                                                         | ✅     |
| API-AUTOMATION-RUNS-014                  | A scheduled cron run records no actor even though a user exists                                                                                                                                                                                                        | ✅     |
| API-AUTOMATION-RUNS-015                  | An anonymous and an authenticated submission of one form are attributed differently                                                                                                                                                                                    | ✅     |
| API-AUTOMATION-RUNS-016                  | The run-detail response carries only fields its published contract declares, including each step's `logs` and the run's `attempts`                                                                                                                                     | ✅     |
| API-AUTOMATION-RUNS-025                  | GET /api/automations/:name/runs answers 404 for an automation the config does not declare                                                                                                                                                                              | ✅     |
| API-AUTOMATION-RUNS-CONTRACT-REGRESSION  | The run detail an API client reads is the one the OpenAPI document describes                                                                                                                                                                                           | [ ]    |
| API-AUTOMATION-RUNS-017                  | A signed-in caller who is not a named approver gets the same 404 an unknown approval id gets                                                                                                                                                                           | ✅     |
| API-AUTOMATION-RUNS-018                  | A caller with no session is refused with 401 and the run stays paused                                                                                                                                                                                                  | ✅     |
| API-AUTOMATION-RUNS-019                  | Resolving an already approved request answers 409 with its status and does not resolve it again                                                                                                                                                                        | ✅     |
| API-AUTOMATION-RUNS-020                  | The pending approvals list shows a request to the approver it names and nothing to another member                                                                                                                                                                      | ✅     |
| API-AUTOMATION-RUNS-021                  | A request for all admins is listed to an admin and not to a member                                                                                                                                                                                                     | ✅     |
| API-AUTOMATION-RUNS-022                  | An approved request leaves the pending list and appears under the approved status                                                                                                                                                                                      | ✅     |
| API-AUTOMATION-RUNS-023                  | A run waiting for approval carries its approvalId in the run detail                                                                                                                                                                                                    | ✅     |
| API-AUTOMATION-RUNS-024                  | A caller with no session is refused with 401 when listing approvals                                                                                                                                                                                                    | ✅     |
| API-AUTOMATION-RUNS-APPROVALS-REGRESSION | An approver finds a request in their list, a stranger cannot resolve it, and the approver resolves it once                                                                                                                                                             | [ ]    |
| API-AUTOMATION-RUNS-026                  | A signed-in member reading a run she did not start gets the 404 an unknown run gets, while the person who started it by hand and an admin read it                                                                                                                      | ✅     |
| API-AUTOMATION-RUNS-027                  | The run list answers a member only the runs she started by hand, with a total that counts only those, while an admin lists every run                                                                                                                                   | ✅     |
| API-AUTOMATION-RUNS-028                  | The runs of one automation answer a member only the runs she started by hand                                                                                                                                                                                           | ✅     |
| API-AUTOMATION-RUNS-029                  | Replaying or cancelling a run is refused with 401 without a session and with the unknown-run 404 to a member who may not read it, and the run is left as it was                                                                                                        | ✅     |
| API-AUTOMATION-RUNS-REGRESSION-2         | A member finds her own export in the run history and nothing of the payroll, while the payroll run stays out of reach                                                                                                                                                  | [ ]    |
| API-AUTOMATION-RUNS-030                  | Replaying a run that waits for approval, was rejected, or was stopped by a filter runs none of its steps                                                                                                                                                               | ✅     |
| API-AUTOMATION-RUNS-031                  | A replay with new `triggerData` is refused with `403` to anyone but an admin, whose replay runs on that data                                                                                                                                                           | ✅     |
| API-AUTOMATION-RUNS-032                  | The replay of a run started by hand is started by the same person, who reads it                                                                                                                                                                                        | ✅     |
| API-AUTOMATION-RUNS-033                  | Cancelling a run that already ended (completed, failed or cancelled) is refused with `409`, saying so, and the run keeps its status                                                                                                                                    | ✅     |
| API-AUTOMATION-RUNS-034                  | The run detail lists the steps a branch path ran under its path step (`steps[].paths[].steps[]`), each with its name, status, output, error and logs, masked like a top-level step; the admin run detail adds each nested step's resolved input                        | ✅     |
| API-AUTOMATION-RUNS-035                  | The run detail lists the steps each loop item ran under its loop step (`steps[].iterations[].steps[]`), in item order, each with its own output                                                                                                                        | ✅     |
| API-AUTOMATION-RUNS-036                  | A step that failed inside a path is identified from the run detail alone: the path it ran in, its name, its resolved input and its error, the steps before it with their logs, and no step after it                                                                    | ✅     |
| API-AUTOMATION-RUNS-REGRESSION-5         | A support desk reads the steps its branches and loops ran from the run detail                                                                                                                                                                                          | ✅     |
| API-AUTOMATION-RUNS-REGRESSION-3         | A member replays her claims and her export, and nothing the rules hold back runs                                                                                                                                                                                       | ✅     |
| API-AUTOMATION-RUNS-REGRESSION-4         | A member cannot cancel an export that already completed                                                                                                                                                                                                                | [ ]    |
| API-AUTOMATION-RUNS-037                  | The approver of a record-triggered run reads the person on the record with the address masked (`l•••@example.com`), on the run detail and the run list, while an admin reads it whole                                                                                  | ✅     |
| API-AUTOMATION-RUNS-038                  | The approver of a comment-triggered run reads masked the addresses the comment trigger carries as plain text (the thread's other authors, the record owner on a first comment, the people mentioned), while an admin reads them whole                                  | ✅     |
| API-AUTOMATION-RUNS-REGRESSION-6         | A manager asked to sign off a leave request reads the employee with the address masked                                                                                                                                                                                 | ✅     |
| API-AUTOMATION-RUNS-039                  | With `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=7`, a sweep deletes the ended runs created more than seven days ago with their steps, and keeps the younger runs and an older run still waiting for approval, on SQLite and PostgreSQL; set to `36500`, it deletes nothing | ✅     |
| API-AUTOMATION-RUNS-040                  | A `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` that is not a whole number from 1 to 36500 refuses to start the server, naming the variable and the value                                                                                                                    | ✅     |
| API-AUTOMATION-RUNS-041                  | A run a `history: minimal` trigger started keeps its status, trigger name, timings and error but no trigger data and no steps, cannot be replayed without new trigger data, while a run of the same automation's `full` trigger keeps everything                       | ✅     |
| API-AUTOMATION-RUNS-042                  | A `history: minimal` run paused on an approval keeps what it needs to resume, finishes its steps once approved, and keeps no trigger data and no steps once it ends                                                                                                    | ✅     |
| API-AUTOMATION-RUNS-043                  | With `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` unset, run history is kept ninety days: a sweep deletes an ended run 100 days old with its steps and keeps one 60 days old                                                                                                | ✅     |
| API-AUTOMATION-RUNS-044                  | A run a `history: minimal` trigger started keeps none of its record references once it completes, and keeps them with its error when it fails, a run of its `full` trigger keeps them all, and a minimal run waiting on an approval keeps them until it ends           | ✅     |
| API-AUTOMATION-RUNS-045                  | A run whose step history cannot be written is never shown as ended without its steps: its end, its steps and its record references are kept together or not at all                                                                                                     | ✅     |
| API-AUTOMATION-RUNS-046                  | A runs page of more than 100 runs is refused with 400 naming the limit, a page of 100 is answered, and a list asked without pageSize is answered as its first page of 100 with the true total                                                                          | ✅     |
| API-AUTOMATION-RUNS-REGRESSION-7         | A busy webhook keeps a short, light run history while its manual trigger keeps full runs                                                                                                                                                                               | ✅     |

### A run ends whole (`-045`)

Closing a run writes its terminal status, its steps and its record references. Written one after the other, a failure between them leaves a run that reads as completed with no steps, and with no references for erasure to find. The three land together or not at all. The E2E criterion makes the database refuse step rows and checks the run is never shown ended without them; the repository's unit test pins the same contract on both engines, since a SQLite fault cannot be injected from a spec.

### The run-detail contract

Each step of `GET /api/automations/runs/:id` carries a `logs` array (a code action's `context.log`
entries) and the run carries `attempts`. Both are declared — `attempts` as `{ attemptNumber,
timestamp, error? }` on `runDetailSchema`, `logs` on `stepResultSchema` — and `handleGetRunDetail`
decodes the body through `runDetailSchema` before sending it, so a field the contract does not
declare cannot reach a client (`API-AUTOMATION-RUNS-016`).

### Steps run inside a path or a loop (`-034` to `-036`)

A nested failure is read from the run detail alone, without instrumenting the config. On `GET /api/automations/runs/:id` and `GET /api/admin/automations/runs/:runId` alike: a `path/branch` step carries `paths`, one entry per path it ran in the order it ran them, each `{ name, steps }`; a `loop/each` step carries `iterations`, one entry per item, each `{ index, steps }`. A nested step has the shape of a top-level step — on the admin detail, its `index` is its position inside its path or item and its `input` is the props it ran with — and nests further when it is itself a path or a loop. Every nested value is masked as a top-level one is. Both keys are absent on every other step, so a client that ignores them reads the run as before.

### Implementation References

- **API Schema**: `src/domain/models/api/automations/automations.ts` (`automationApprovalSchema`, `listAutomationApprovalsQuerySchema`, `listAutomationApprovalsResponseSchema`, `runDetailSchema.approvalId`)
- **Who may read a run** (RUNS-026 … -029): `src/presentation/api/automations/routes.ts` and `runs-handlers.ts`; the run row carries `startedByHand` and `triggeredByUserId`, and the approver rule is `loadApprovalCaller` plus the approver match `resolve-automation-approval.ts` applies.
- **Approvals list + resolution**: `src/presentation/api/automations/approvals-handlers.ts` (`GET /api/automations/approvals`, behind the same session gate as the runs read API), `src/application/use-cases/automations/list-automation-approvals.ts`, `src/presentation/api/automations/runs-handlers.ts`
- **Retry Config**: `src/domain/models/app/automations/retry.ts`
- **Run table (Postgres)**: `src/infrastructure/database/drizzle/schema/automation.ts`
- **Run table (SQLite)**: `src/infrastructure/database/drizzle/schema-sqlite/automation.ts`
- **Run persistence**: `src/infrastructure/database/repositories/automations/automation-run-repository-live.ts`
- **Actor resolution**: `src/application/use-cases/automations/run-automation.ts` (`buildStepContext`)
