# Automation Runs

> Every trigger firing records a run. This page covers its statuses, how to inspect one, and what replay does and does not repeat.

Each time a trigger fires, Sovrium records a **run**: the trigger payload, each step's status and output, and the outcome. The runs API lists, inspects, replays and cancels them.

```bash
curl -fsS '/api/automations/runs?status=failed&automationName=welcome-email'
curl -fsS '/api/automations/runs?automationName=sync-stock&triggerName=warehouse'
```

## The API

| Method and path                                                   | Purpose                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `GET /api/automations/runs`                                       | List runs, paginated and filterable by status, automation or trigger name                   |
| `GET /api/automations/runs/:id`                                   | One run in detail: per-step results, logs and retries                                       |
| `GET /api/automations/:name/runs`                                 | One automation's runs in detail, newest first; `404` for a name the config does not declare |
| `POST /api/automations/runs/:id/replay`                           | Replay a run, resuming from the first failed step                                           |
| `POST /api/automations/runs/:id/cancel`                           | Cancel a run that is queued, running or waiting                                             |
| `POST /api/automations/runs/:runId/approvals/:approvalId/approve` | Resolve a paused approval: named approvers or an admin                                      |
| `POST /api/automations/runs/:runId/approvals/:approvalId/reject`  | Reject a paused approval: named approvers or an admin                                       |
| `GET /api/automations/approvals`                                  | The approval requests the caller may resolve                                                |

A run records the trigger that started it. `triggerName` is the trigger's own `name`, else its type (`webhook`, `cron`). A replay, and a run resumed after an approval or a delay, keep the trigger of the run they continue.

Every field a response carries is declared in the published OpenAPI document.

## What a run shows

A run lists each step with its status, output, error and `logs` (what a code step wrote with `context.log`, secrets masked). `attempts` holds the retry history of the last step that ran under a retry policy.

A `path/branch` step lists the paths it ran under `paths`, and a `loop/each` step its items under `iterations`, each with the `steps` run inside. A failure deep inside a branch reads from the run detail alone.

The admin detail, `GET /api/admin/automations/runs/:runId`, adds what a run page needs:

- each step's `startedAt`, `completedAt` and `durationMs`;
- `failedStep` (`{ index, number, label }`) and `failureKind`: `defect` when Sovrium stopped the run on an internal error, `step` when one of the run's steps failed;
- `approvalId` on a run waiting for an approval, `resumeAt` on a run waiting on a delay;
- `parentRunId` and `childRunIds` for runs started by an `automation/call`.

:::details Filtering the admin history
`GET /api/admin/automations/runs` takes the public filters plus:

- `?onDemand=true` keeps the schedule runs an operator started by hand, `false` the others. Any other value is refused with `400`.
- `?routine=true` lists every run. Without it, the history hides routine runs: those of a trigger with `history: minimal` or `none`, or of a schedule firing every minute or more often, that ended without a failure, a cancellation or a wait.
- `?submissionId=` keeps the runs one form submission started.
- `?q=` searches the automation name and the failure message only.

:::

## Run statuses

Fifteen values. Filtering `?status=` by anything else matches nothing.

| Status                  | Meaning                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `held`                  | Started during a burst past the automation's flood protection; waits for an operator to release or discard it                              |
| `queued`                | Waiting for a concurrency slot                                                                                                             |
| `running`               | Executing now                                                                                                                              |
| `waiting-approval`      | Paused on an approval step until someone decides                                                                                           |
| `waiting-delay`         | Parked on a wait longer than one minute until its `resumeAt`                                                                               |
| `rejected`              | An approval step's request was rejected, and the run stopped there                                                                         |
| `completed`             | Every action succeeded                                                                                                                     |
| `completed-with-errors` | Finished, but a step failed under `continueOnError`, at any depth in a path or loop, or a loop skipped an item under `continueOnItemError` |
| `failed`                | An action errored, or the server stopped while the run was in progress                                                                     |
| `timed-out`             | Exceeded the automation-level or action-level timeout                                                                                      |
| `exhausted`             | Failed after every configured retry attempt (the dead letter)                                                                              |
| `skipped`               | A `filter` step stopped the run before its remaining actions, as written                                                                   |
| `cancelled`             | Cancelled through the API                                                                                                                  |
| `pending`               | Never written by the engine; kept in the list so existing API clients keep working                                                         |
| `retrying`              | Never written by the engine; kept in the list so existing API clients keep working                                                         |

After its retries run out, a run reads `exhausted` and the `automation-failure` trigger fires with the attempt history.

:::details Runs interrupted by a restart

- A server that crashes or is killed mid-run leaves the run unfinished. At the next start, every run still `running` or `queued` is closed as `failed` with `Interrupted: the server stopped during this run`, and the operators receive one email counting them.
- On `SIGTERM`, a run still going is closed the same way before the process exits.
- A run waiting for an approval or on a long delay survives a restart. A delay that passed while the server was down resumes at the next start.

:::

## Step statuses

Seven values, distinct from the run statuses.

| Status      | Meaning                                                              |
| ----------- | -------------------------------------------------------------------- |
| `pending`   | Not started yet                                                      |
| `running`   | Executing now                                                        |
| `completed` | Succeeded                                                            |
| `failed`    | Errored                                                              |
| `filtered`  | Intentionally stopped by a `filter` action                           |
| `skipped`   | Not run: downstream of a failure, or during a replay                 |
| `waiting`   | A loop or a path the run is parked inside, completed when it resumes |

## Replay resumes from the failed step

A replay creates a new run that starts at the first failed step, then runs every step after it. Steps that completed are recorded `skipped` and never run again, so a replay cannot send the same email twice. A later step reads the output they recorded the first time.

```bash
curl -fsS -X POST '/api/automations/runs/7f3c9a/replay'
```

To run every step again, trigger the automation again. A run a person started by hand replays as that person; any other replays as the system.

:::details When a replay runs nothing or is refused

- A run a filter stopped, a run waiting on or refused by an approval, and a run an early return ended have nothing to resume: the replay runs no step. A timed-out run resumes at the step the timeout interrupted.
- A body with `triggerData` replays with a new payload. Only an admin may send one; anyone else gets `403` and replays by sending no body.
- A run whose trigger keeps no data (`history: minimal` or `none`, or a confidential automation) needs new `triggerData`, or is refused with `409`.

:::

## Cancelling a run

`POST /api/automations/runs/:id/cancel` stops a run that is queued, running, or waiting for an approval or a delay. Cancelling a run waiting for an approval rejects its request, so a later answer resumes nothing.

:::details When a cancel is refused
A run that already ended is refused with `409` and keeps its status. Replay it instead.
:::

## Who may read a run

An admin reads, replays and cancels every run. So does the person who started a run by hand (a manual trigger, a button, a `session` webhook), and an approver that run's request names. Anyone else signed in gets `404`, and a caller with no session `401`.

:::details What a named approver sees

- A step's `output`, `error` and `logs` read `null` once the step read a table, column or row she may not read through the records API. Every step after it reads `null` too; names, statuses and timings stay.
- A record or comment trigger's `triggerData` reads `null` unless she may read every column and linked record it holds.
- A person's email address in the run reads masked (`l•••@example.com`) for anyone but an admin. The automation itself still uses the full address.
- A request message that names a step she may not read reads `null`. A fixed question is always shown.
- A run started by an `automation/call` or a failure handler is judged by what the calling run had read, up to 10 runs and 1 000 records back. Past that, its data is withheld.

:::

:::details Runs after an account is erased

- A run that touched the erased person's records keeps its steps, statuses and timings, and loses every value it captured. Its detail carries `valuesErasedAt`.
- A run that was handed a value by such a run is scrubbed too, whatever history either keeps and whether or not it paused on the way: a run started by `automation/call` or by a request to the app's own webhook, manual-trigger or page-button endpoint, or to its MCP automation tools, a failure handler, and a run that kept the answer of any of them.
- A run still waiting on a delay or an approval with such values is cancelled, and an answer to its request is refused with `409`.
- Values from outside the app (a webhook's request, an anonymous form) name nobody and are kept.

:::

## Related reading

- **Run History & Pausing**: how long runs are kept, lighter history per trigger, confidential runs and pausing.
- **Retry & Failure Handling**: retries, timeouts and the `automation-failure` trigger.
