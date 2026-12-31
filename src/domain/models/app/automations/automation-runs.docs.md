# Automation Runs

> Every trigger firing records a run. This page covers its statuses, how to inspect one, and what replay does and does not repeat.

Use when the person asks: "did my automation run?", "why did the welcome email fail?", "show me the failed runs", "what happened in last night's sync?".

## Operation

No operation ships for this: read the runs API below.

## Config

```bash
curl -fsS 'https://<app>/api/automations/runs?status=failed&automationName=welcome-email'
curl -fsS 'https://<app>/api/automations/runs?automationName=sync-stock&triggerName=warehouse'
curl -fsS 'https://<app>/api/automations/runs/7f3c9a' # one run: each step's status, output, logs
```

## Constraints on the API

- `GET /api/automations/runs`: paginated, filterable by `status`, `automationName`, `triggerName`; at most 100 per page, the first page of 100 with the total by default. `GET /api/automations/runs/:id`: one run. `GET /api/automations/:name/runs`: one automation's runs, newest first; `404` for an undeclared name.
- Replay, cancel and approvals: **Replaying and Cancelling Runs**. Who may read a run: **Who May Read a Run**. Retention and pausing: **Run History & Pausing**. Retries: **Retry & Failure Handling**.
- `triggerName` is the trigger's `name`, else its type. A replay, and a run resumed after an approval or a delay, keep the trigger of the run they continue.
- Each step shows its status, output, error and `logs` (what a code step wrote with `context.log`, secrets masked); `attempts` holds the retry history of the last step run under a retry policy. A `path/branch` step lists its `paths`, a `loop/each` its `iterations`, each with the `steps` run inside.
- `GET /api/admin/automations/runs/:runId` adds each step's `startedAt`, `completedAt`, `durationMs`; `failedStep` (`{ index, number, label }`) and `failureKind` (`defect`: Sovrium stopped on an internal error; `step`: a step failed); `approvalId`, `resumeAt`; `parentRunId`, `childRunIds` for `automation/call`.
- `GET /api/admin/automations/runs` also takes `?onDemand=true|false` (any other value `400`), `?routine=true` (else runs of `history: minimal` or `none`, or of a schedule every minute or more often, that ended without failure, cancellation or wait are hidden), `?submissionId=`, and `?q=` (automation name and failure message only).

## Constraints on statuses

- Run, fifteen values (any other `?status=` matches nothing): `held` (flood protection), `queued`, `running`, `waiting-approval`, `waiting-delay` (a wait over one minute, until `resumeAt`), `rejected`, `completed`, `completed-with-errors` (a step failed under `continueOnError` at any depth, or a loop skipped an item under `continueOnItemError`), `failed` (an action errored, or the server stopped), `timed-out`, `exhausted` (failed after every retry; the `automation-failure` trigger fires with the attempts), `skipped` (a `filter` step stopped it), `cancelled`. `pending` and `retrying` are never written; they stay for old clients.
- Step, seven values: `pending`, `running`, `completed`, `failed`, `filtered` (stopped by a `filter`), `skipped` (after a failure, or in a replay), `waiting` (a loop or path the run is parked in).
- On `SIGTERM`, every run still going is closed `failed` with `Interrupted: the server stopped during this run`, and operators get one email counting them.
- A crashed server's run stays `running` until closed: on SQLite at the next start; on PostgreSQL once the crashed server's hold lapses (about a minute after the crash for a starting server, within five minutes more for a running one).
- On PostgreSQL a server paused longer than its hold checks it still holds a run before the next step, and stops it if another server closed it; unable to reach the database, the step waits. A run waiting for an approval or a long delay survives a restart; a delay that passed meanwhile resumes at the next start.

## Prove it live

`curl -fsS 'https://<app>/api/automations/runs?status=failed'` as an admin lists the failed runs with their total; one run's detail names the failed step and its error.
