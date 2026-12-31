# Replaying and Cancelling Runs

> Run a failed automation again from the step that failed, cancel a run still going, and answer the approvals a run waits on.

Use when the person asks: "retry the failed sync", "run it again but don't send the email twice", "stop that automation, it's stuck", "approve the pending payment run".

## Operation

No operation ships for this: call the runs API below.

## Config

```bash
curl -fsS -X POST 'https://<app>/api/automations/runs/7f3c9a/replay'   # resume from the failed step
curl -fsS -X POST 'https://<app>/api/automations/runs/7f3c9a/cancel'   # stop a queued, running or waiting run
curl -fsS 'https://<app>/api/automations/approvals'                     # the requests the caller may resolve
curl -fsS -X POST 'https://<app>/api/automations/runs/7f3c9a/approvals/a12/approve'
```

## Constraints on replay

- A replay creates a new run starting at the first failed step, then every step after it. Completed steps are recorded `skipped` and never run again, so it cannot send the same email twice; later steps read what they recorded the first time. A run Sovrium stopped on an internal error resumes at the step it was in, which may already have acted: check before you replay a step that sends or pays.
- Who may replay or cancel: an admin, or the person who started the run by hand while the automation still lets her start it (its `requiredRole` and `permissions.trigger`). Anyone else gets `404`, even for a run she may read.
- Refused: a replayed step that reads a value the history shows as `***`, such as a password a step made up. The step fails and the run ends `failed`; the steps before it ran. Trigger the automation again.
- To run every step again, trigger the automation again.
- A run a person started by hand replays as that person; any other as the system.
- Runs no step: a run a filter stopped, a run waiting on or refused by an approval, a run an early return ended. A timed-out run resumes at the step the timeout interrupted.
- A body with `triggerData` replays with a new payload; only an admin may send one (anyone else `403`, and replays by sending no body).
- A run whose trigger keeps no data (`history: minimal` or `none`, or a confidential automation) needs new `triggerData`, else `409`.

## Constraints on cancel

- Stops a run that is queued, running, or waiting for an approval or a delay. Cancelling a run waiting for an approval rejects its request, so a later answer resumes nothing.
- A run that already ended: `409`, status kept. Replay it instead.

## Constraints on approvals

- `.../approvals/:approvalId/approve` and `.../reject` resolve a paused approval: the named approvers or an admin.
- `GET /api/automations/approvals` lists the requests the caller may resolve.

## Prove it live

Replay a run whose email step succeeded and whose next step failed: the new run shows the email step `skipped`, and no second email arrives.
