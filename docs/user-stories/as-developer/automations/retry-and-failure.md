# Retry & Failure Handling

> **Feature Area**: Automations - Retry & Failure Handling
> **Schema**: `src/domain/models/app/automations/retry.ts`

---

## Overview

Sovrium automations support configurable retry policies and composable failure handling. When an automation fails after exhausting retries, or times out, the platform automatically notifies the app's admin-tier users and any operator addresses in `SOVRIUM_NOTIFY_TO`. For custom failure handling, developers use the `automation-failure` trigger to build dedicated failure-response automations using any existing actions.

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-001: Automation-Level Retry Configuration

**As a** developer,
**I want to** configure retry behavior for automations,
**so that** transient failures are automatically retried with appropriate backoff strategies.

### Configuration

```yaml
automations:
  - name: sync-external-data
    trigger:
      type: cron
      expression: '0 */6 * * *'
    retry:
      maxAttempts: 3
    actions:
      - name: fetch-data
        type: http
        operator: request
        props:
          url: 'https://api.example.com/data'
          method: GET
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                   | Status |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-001                        | Retry configuration accepts `maxAttempts`                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-RETRY-002                        | A run that keeps failing retries with exponential backoff and ends `exhausted`                                                                                                                              | ✅     |
| APP-AUTOMATION-RETRY-018                        | An `http` action answered with a 4xx other than 429 is not retried: one request is made and the run ends `failed`, not `exhausted`                                                                          | ✅     |
| APP-AUTOMATION-RETRY-019                        | An `http` action answered with a 5xx is retried up to the configured attempts before the run ends `exhausted`                                                                                               | ✅     |
| APP-AUTOMATION-RETRY-020                        | An `http` action answered 429 or 503 with `Retry-After: 2` is not retried before two seconds have passed, the random retry wait being shorter                                                               | ✅     |
| APP-AUTOMATION-RETRY-078                        | With `SOVRIUM_DEV_RETRY_DELAY=max` on a development server, an `http` action answered 500 with three attempts is retried one second after the first call, then two seconds after the second                 | ✅     |
| APP-AUTOMATION-RETRY-079                        | Without that setting, each retry of an `http` action answered 500 waits at most its bound: one second before the second attempt, two before the third, four before the fourth                               | ✅     |
| APP-AUTOMATION-RETRY-080                        | An `http` action answered 503 with a `Retry-After` that ends after the automation's `timeout` is not retried: the run ends `failed` at once, with the 503 as its error, not `timed-out` and not `exhausted` | ✅     |
| APP-AUTOMATION-RETRY-081                        | An `http` action answered 429 with `Retry-After: 2` is retried two seconds later, the requested wait taking the place of the retry delay rather than adding to it                                           | ✅     |
| APP-AUTOMATION-RETRY-082                        | A `retry` naming `delayMs` or `strategy`, or a step that runs in memory naming `retry` or `timeout`, is refused at startup, the message naming what replaced it                                             | ✅     |
| APP-AUTOMATION-RETRY-CONFIGURATION-REGRESSION-2 | Retries spend their budget on transient failures only, and wait as long as the server asks                                                                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/retry.ts`
- **What is retried (018..020)**: an `http` action fails on any non-2xx answer. `settleAttempt` in `src/application/use-cases/automations/run/step-retry.ts` retries transient outcomes only (`isTransientFailure` in `retry-classification.ts`: no response, 408, 429, 5xx); any other failure ends the run `failed`, not `exhausted`. A `429` or `503` with `Retry-After` is waited exactly that long, unless the wait would end past the run's deadline.
- **How long a retry waits (078, 079)**: exponential backoff with full jitter (`retry-schedule.ts`): attempt `n` starts after a random share of the smaller of 60 seconds and `2^(n−2)` seconds. The curve and the set of retried outcomes are the engine's; no option changes them.

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-002: Platform Failure Notifications

**As a** developer,
**I want to** have the platform automatically notify app admins when any automation fails,
**so that** failures are never silently lost — without requiring per-automation notification config.

### Behavior

When a run ends in a final failure — **failed after all retries are exhausted**, or **timed out** — the platform automatically:

1. Emails every **admin-tier** user: `admin`, `admin-editor`, `admin-viewer`, `operator`, and any custom role declared as admin-equivalent in `auth.roles[]`. **Banned** users are never emailed. Each recipient can switch these alerts off from the **Notifications** section of their profile page in the operator console; the preference defaults to on.
2. Also emails every address listed in the `SOVRIUM_NOTIFY_TO` environment variable (a comma-separated list, validated at boot). These addresses are reached even by an app that declares no `auth:` block — a cron-only app still needs to hear about its failures — while admin-tier users are added only when `auth:` exists. An address that appears in both is emailed once.
3. Prefixes the subject with the app's name, so an operator running several apps knows which one failed before opening the email: `[Acme CRM] Automation failed: sync-invoices`. The app and engine versions, `<app> v<version> (Sovrium v<engine>)`, appear in the email's footer.
4. Names the automation and the error in the body, and says so when the run **timed out** rather than failed. The error text is shown escaped: an error message carrying HTML is displayed as text, never interpreted. It is also summarised before it is sent: a value a database constraint echoes back — `Key (email)=(ada@example.com)` in a unique violation — is replaced, so the email shows `Key (email)=(…)` and names the column without leaking the record it collided with.
5. Links **absolutely** to the operator console's automations page, built from `BASE_URL` (`https://ops.example.com/_admin/runs`), so the link works from any mail client. Without `BASE_URL` the email names the run id instead of a link.
6. Does NOT send notifications for intermediate retry attempts — only on final failure.

`SOVRIUM_NOTIFY_AUTOMATIONS=off` switches every automation alert off for the whole instance; it is `on` when unset.

An automation whose next run is its own retry (a poll on `* * * * *`) can say when a failure is worth an email: `notify.afterConsecutiveFailures: 3` sends the email only once three runs in a row have ended in a final failure. The email then says how many runs failed in a row and when the first of them failed; later failures within the hour are held back for the hourly summary as usual. Only a `completed` run resets the count (a run that completes with errors does not), an interrupted run neither counts nor resets, and the count is read from the automation's run history, so a restart does not lose it. A trigger on `history: none` keeps no row of a successful run, so a success under it does not reset the count. Absent, or `1`, every final failure counts. Its criteria live with this story's own spec, `specs/automations/retry-and-failure/platform-failure-notifications.spec.ts`.

```yaml
automations:
  - name: pull-state
    trigger: { type: cron, expression: '* * * * *', history: none }
    notify:
      afterConsecutiveFailures: 3
    actions:
      - name: get
        type: http
        operator: get
        props: { url: https://example.org/state, timeout: 15000 }
```

This is analogous to Zapier's built-in email notifications for failed Zaps. No app configuration is required: the recipients follow the roles, the profile preference and two environment variables.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                | Status |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-003 | Platform sends email to admin role users on automation failure                                                                                                                                           | ✅     |
| APP-AUTOMATION-RETRY-004 | The notification names the automation and the error, and links absolutely to the console's automations page built from `BASE_URL`                                                                        | ✅     |
| APP-AUTOMATION-RETRY-005 | Notifications are sent only after all retry attempts are exhausted                                                                                                                                       | ✅     |
| APP-AUTOMATION-RETRY-021 | The subject names the app; the app and engine versions appear in the footer                                                                                                                              | ✅     |
| APP-AUTOMATION-RETRY-022 | A timed-out run notifies admins, and the email says it timed out                                                                                                                                         | ✅     |
| APP-AUTOMATION-RETRY-023 | Users with the operator and admin-editor roles are notified; banned admins and members are not                                                                                                           | ✅     |
| APP-AUTOMATION-RETRY-024 | An admin who switched automation alerts off receives nothing                                                                                                                                             | ✅     |
| APP-AUTOMATION-RETRY-025 | Addresses in `SOVRIUM_NOTIFY_TO` are notified, also for an app with no auth                                                                                                                              | ✅     |
| APP-AUTOMATION-RETRY-026 | `SOVRIUM_NOTIFY_AUTOMATIONS=off` sends no notification                                                                                                                                                   | ✅     |
| APP-AUTOMATION-RETRY-027 | Error text containing HTML is shown escaped in the email                                                                                                                                                 | ✅     |
| APP-AUTOMATION-RETRY-039 | The immediate failure alert shows a constraint payload as `Key (email)=(…)`, never the value                                                                                                             | ✅     |
| APP-AUTOMATION-RETRY-045 | The failure alert says the automation failed "after using all of its retries" only when its retry policy allowed more than one attempt and they were all spent; otherwise it says plainly that it failed | ✅     |
| APP-AUTOMATION-RETRY-059 | With `notify.afterConsecutiveFailures: 3`, two failures followed by a completed run send no email and hold nothing back for the hourly summary                                                           | ✅     |
| APP-AUTOMATION-RETRY-060 | With `notify.afterConsecutiveFailures: 3`, the third failure in a row sends one email saying how many runs failed in a row, with the last error, and a fourth is held back                               | ✅     |
| APP-AUTOMATION-RETRY-061 | The count of failures in a row survives a server restart, so the third failure after a restart still sends the email                                                                                     | ✅     |
| APP-AUTOMATION-RETRY-062 | `notify.afterConsecutiveFailures` below 1 or not a whole number is refused at boot, naming the option                                                                                                    | ✅     |

### Implementation References

- **Use case**: `src/application/use-cases/automations/notify-platform-failure.ts` (recipient resolution + templated email; dispatched from `run-automation.ts` post-run, alongside `dispatchFailureHandlers`)
- **E2E Spec**: `specs/automations/retry-and-failure/platform-failure-notifications.spec.ts`
- **Schema**: `src/domain/models/app/automations/retry.ts`

---

### Composable Failure Handling

**As a** developer,
**I want to** build custom failure-response automations using the `automation-failure` trigger,
**so that** I can implement sophisticated error handling workflows (Slack alerts, PagerDuty, Jira tickets) using the same actions available everywhere else.

#### Overview

Instead of a per-automation `onFailure` block with limited notification types, Sovrium uses a composable approach: developers create separate automations with the `automation-failure` trigger. These failure-handler automations have access to the full action catalog (email, HTTP, record, code, etc.) and can target specific automations or act as global catch-all handlers.

See [triggers/automation-failure.md](triggers/automation-failure.md) for full trigger specification, YAML examples, and acceptance criteria.

#### Acceptance Criteria

_All acceptance criteria for the automation-failure trigger are defined in [triggers/automation-failure.md](triggers/automation-failure.md) (APP-AUTOMATION-TRIGGER-FAILURE-001 through 004)._

#### Implementation References

- **Trigger schema**: `src/domain/models/app/automations/trigger/automation-failure.ts`
- **Trigger spec**: [triggers/automation-failure.md](triggers/automation-failure.md) — Full trigger configuration, data context, and acceptance criteria
- **Action: Automation Call**: [actions/automation/call.md](actions/automation/call.md) — Can call other automations from failure handlers

---

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-004: Timeout Handling

**As a** developer,
**I want to** configure timeouts at both automation and action levels,
**so that** long-running or stuck executions are automatically terminated and reported.

### Overview

Timeouts prevent runaway automations from consuming resources indefinitely. An automation-level `timeout` (in milliseconds) caps the total execution time. Per-action timeouts can be set via the action's `timeout` property to limit individual steps. When a timeout fires, the run is marked as `timed-out` — distinct from `failed` — so operators can distinguish between errors and excessive duration.

**The default.** An automation with no `timeout` gets 900000 ms — fifteen minutes. The operator changes that default for the whole instance with the `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS` environment variable (a whole number of milliseconds between 1000 and 3600000, checked at boot); an automation's own `timeout` always wins over it. `automation.timeout` accepts 1000 to 3600000 (one hour); `action.timeout` keeps its 900000 ceiling.

**Only active execution counts.** A run is timed from the moment it leaves the concurrency queue, not from the trigger: its `startedAt` is that admission instant (a run still queued has none yet), and its `durationMs` measures from there. Time spent suspended on a human approval is not counted either. The trigger instant is still kept, as the run's creation time.

**What a timed-out run keeps.** The steps that finished before the timeout stay in the run's history with their output; every action the run never reached is listed as `skipped`.

**Runs the engine lost track of** are closed by the stuck-run sweep described in [US-AUTOMATIONS-RETRY-AND-FAILURE-010](#us-automations-retry-and-failure-010-stuck-run-sweep).

### Configuration

```yaml
automations:
  - name: data-sync
    trigger:
      type: cron
      expression: '0 */6 * * *'
    timeout: 30000 # 30 seconds for entire automation
    actions:
      - name: fetch-external
        type: http
        operator: request
        timeout: 10000 # 10 seconds for this action only
        props:
          url: 'https://slow-api.example.com/data'
          method: GET
      - name: process-data
        type: code
        operator: run
        props:
          code: 'async function execute(ctx) { return ctx.steps.fetch-external.data }'
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                     | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-006 | Automation with timeout config is terminated when execution exceeds the configured duration                   | ✅     |
| APP-AUTOMATION-RETRY-007 | Per-action timeout terminates only that action; retry/continueOnError applies normally                        | ✅     |
| APP-AUTOMATION-RETRY-008 | Timed-out runs are queryable via runs API with status "timed-out" and duration recorded                       | ✅     |
| APP-AUTOMATION-RETRY-040 | With no `timeout` set, a run that exceeds the default timeout ends `timed-out`                                | ✅     |
| APP-AUTOMATION-RETRY-041 | A timed-out run keeps the steps that completed before the timeout, and lists the remaining actions as skipped | ✅     |
| APP-AUTOMATION-RETRY-042 | `timeout: 3600000` is accepted and `3600001` is refused                                                       | ✅     |
| APP-AUTOMATION-RETRY-044 | A run's duration excludes the time it waited in the queue                                                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` (timeout field)
- **Default override**: `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS` (`src/domain/models/process-env/automations.ts`)
- **E2E Spec**: `specs/automations/retry-and-failure/timeout-handling.spec.ts`
- **Engine**: `docs/infrastructure/automations/automation-engine.md`
- **Console note**: the run history's "Started" column is blank for a run that is still queued.

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-005: Dead Letter and Exhaustion

**As a** developer,
**I want to** know when all retry attempts for an automation are exhausted,
**so that** I can investigate failures and take corrective action.

### Overview

When an automation fails after exhausting all configured retry attempts (maxAttempts), the run transitions to an `exhausted` status — distinct from per-attempt `failed`. Each attempt is recorded with its timestamp, error message, and stack trace. The `automation-failure` trigger fires after exhaustion, providing the failure handler with the full attempt history. This mirrors n8n's dead letter pattern and Make's "incomplete executions" storage.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-009 | Run status becomes "exhausted" after all retry attempts fail (distinct from per-attempt "failed")                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-RETRY-010 | Each retry attempt is recorded with timestamp, error message, and attempt number via runs API                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-RETRY-011 | Failure handler receives attempt count, all error details, and automationName on exhaustion                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-RETRY-093 | The detail of a run someone started by hand shows her an attempt refused because another record holds the value as `Resource not found`, whether the next attempt succeeds or fails for another reason, while an admin reads the write's own reason                                                                                                        | ✅     |
| APP-AUTOMATION-RETRY-094 | Starting such a run lists the refused attempt the same way when the run then succeeds, in the trigger's answer and in the run a page press answers, while an admin reads the write's own reason                                                                                                                                                            | ✅     |
| APP-AUTOMATION-RETRY-095 | An automation's MCP tool answers a member's AI client the refused attempt the same way when the run then succeeds, while an admin's key reads the write's own reason                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-RETRY-096 | A manual run whose script makes a write through `context.actions` that is refused because another record holds the value, and does not handle the refusal, reads `Resource not found` to its starter in the trigger's answer, the run detail, the step and each attempt, with or without a retry policy, while an admin reads the write's own reason       | ✅     |
| APP-AUTOMATION-RETRY-097 | The same refusal reads the same way when the script reaches the write through a named action (`context.actions.ref`) or through an automation it calls (`context.actions.automation.call`)                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-RETRY-098 | A script that catches a refused write and returns an answer, or throws an error, in its own words is shown as its author wrote it, to the run's starter and to an admin alike                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-RETRY-099 | A script that catches a refused write and throws that same error again is read as one that never caught it: `Resource not found` to the run's starter, the write's own reason to an admin                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-RETRY-100 | A visitor who is not signed in and presses a button on a public page reads `Resource not found` for a run refused, at each of its attempts, because another record holds the value, while an admin reads the write's own reason on each attempt                                                                                                            | ✅     |
| APP-AUTOMATION-RETRY-101 | An error that leaves a script outside the code it awaits, from a call never awaited or a throw from a timer, reads to the run's starter and to an admin as the same error would, awaited: its own message, without the script's text, the engine's files or what a thrown object holds; a refused write wrapped in another error reads as that outer error | ✅     |
| APP-AUTOMATION-RETRY-102 | When the line of a script that throws holds a value filled from `$env`, that value is nowhere in the answer to the start, each attempt of a retried step included, nor in the run detail; inside the error's own message it reads `***`                                                                                                                    | ✅     |
| APP-AUTOMATION-RETRY-103 | The server log holds the detail of an error a script never handled, the refusal inside it included, with configured secret values replaced by `***`; a confidential automation's error is not logged                                                                                                                                                       | ✅     |

### What a failed attempt shows its starter (093..095)

A run started by hand shows its starter an attempt refused because another record holds the value as `Resource not found`. When the last attempt is the refused one, the run detail already does (`APP-AUTOMATION-ACTION-RECORD-AUTHORITY-048`). The rule (DEC-2033) is about the attempt, not about how the run ends: **each failed attempt reads as she would have been told had the run stopped there**. So a run that succeeds at its second attempt, and one whose second attempt fails for a reason of its own, both show the first attempt that way: in the run's `attempts`, in the step's output, and in every answer that lists them. An admin reads every attempt's own reason.

### What a script's refused write answers (096..100)

A code step's script may make the write itself, through `context.actions`. The rule (DEC-2037): **a refusal the script does not handle is the engine's word, so the run's starter reads it as she reads any refused write**, `Resource not found`, wherever the run is read (`-096`), whether the script wrote the record directly, through a named action or through an automation it calls (`-097`). What a script says in its own words is its author's statement and stays as written (`-098`). A script that throws the very error it caught has said nothing of its own, so it reads as if it had never caught it (`-099`). An admin reads the reason on every road. A visitor who is not signed in is a starter like any other who is not an admin (`-100`).

### What an error a script never handles answers (101..103)

An error may leave a script outside the code it awaits: a call nobody waits for, a throw from a timer. The step fails with it. The rule (DEC-2037, point 6): **it reads exactly as the same error would have, awaited**. That is its own message, for the run's starter and for an admin, and nothing of the script's text, the engine's files or the other properties of a thrown object (`-101`). The refused write left on its own is already read that way, and so is an outside request that is refused: `-101` keeps both beside the others. A refused write the script wrapped in an error of its own is the author's error, so both readers get the outer message.

A script's text is filled with the `$env` values it names before it runs, so a line of it may hold a secret. Such a value is read nowhere in the run, the attempts listed in the answer to the start included (`-102`). Whoever operates the instance still finds the whole error in the server log, the refusal inside it included, with configured secrets masked. The log keeps nothing of an automation marked `confidential` (`-103`).

### Implementation References

- **Schema**: `src/domain/models/app/automations/retry.ts`
- **Failure trigger**: `src/domain/models/app/automations/trigger/automation-failure.ts`
- **A script's refused write** (-096, -097, -099, DEC-2037): the mark of a refusal travels with the error the script receives and comes back when that same error ends the script, across the worker's messages (`src/application/use-cases/automations/action-handlers/code-step-protocol.ts`, `code-step-worker.ts`, `code-step-session.ts`), then `clientErrorOf` (`src/application/use-cases/automations/run/step-record.ts`) shapes what the starter reads. It is never judged by comparing texts.
- **An error a script never handles** (-101 to -103, DEC-2037 point 6): the worker's `error` listener ends the step as the same error awaited would, and describes the error for the log (`src/application/use-cases/automations/action-handlers/code-step-worker.ts`, `unhandled-error.ts`). `code.ts` writes that description, secrets masked, unless the automation is `confidential`. `maskSecretText` (`src/application/use-cases/automations/run/redacted-text.ts`) masks the errors an output lists: a retried step's attempts and a loop's failed items.

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-006: Partial Failure Recovery

**As a** developer,
**I want to** see which steps completed and which were skipped when an automation fails mid-pipeline,
**so that** I can replay the automation from the failure point without re-executing completed steps.

### Overview

When an automation with 5 actions fails at action 3, actions 1-2 should show status `completed`, action 3 shows `failed`, and actions 4-5 show `skipped`. The runs API exposes per-step status. When replaying a failed run, execution resumes at the failed step: that step runs again, then every step after it. Completed steps are not re-executed (idempotent resume); they are recorded `skipped` and their recorded outputs are reused, so a later step reads the value the first run produced. If the failed step fails again, the steps after it stay `skipped` and the replay ends `failed`. A run that timed out resumes at the step the timeout interrupted. Running every step again is a new trigger, not a replay. If `continueOnError` is set on the failing action, subsequent actions still execute and the run status becomes `completed-with-errors`.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                         | Status |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-012 | When action N fails, actions before N show "completed" and actions after N show "skipped"                                                                         | ✅     |
| APP-AUTOMATION-RETRY-013 | Replaying a partially failed run runs the failed step again and every step after it, while the steps that completed are recorded skipped and their outputs reused | ✅     |
| APP-AUTOMATION-RETRY-014 | Action with continueOnError allows subsequent actions to execute; run status is "completed-with-errors"                                                           | ✅     |
| APP-AUTOMATION-RETRY-055 | When the failed step fails again on replay, it is recorded failed with its error and logs, the steps after it stay skipped, and the replay ends failed            | ✅     |

### Implementation References

- **Engine**: `docs/infrastructure/automations/automation-engine.md` (automation_run_steps table)
- **Runs API**: `docs/user-stories/as-developer/automations/runs-api.md`

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-007: Idempotency

**As a** developer,
**I want to** ensure retried and replayed automations don't produce duplicate side effects,
**so that** transient failures can be safely retried without data corruption.

### Overview

When retrying after a mid-pipeline failure, already-completed steps are skipped (idempotent resume). Webhook triggers support an optional `deduplicationKey` — a template expression evaluated against the payload — to prevent duplicate runs from identical payloads within a configurable time window. Manual replay from the runs API always creates a new run (never modifies the original), preserving audit history. This follows Zapier's trigger deduplication pattern.

### Configuration

```yaml
automations:
  - name: process-order
    trigger:
      type: webhook
      method: POST
      deduplicationKey: '{{body.orderId}}'
      deduplicationWindow: 300 # 5 minutes in seconds
    actions:
      - name: createRecord
        type: record
        operator: create
        props:
          table: orders
          data:
            orderId: '{{trigger.data.body.orderId}}'
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                  | Status |
| ------------------------ | ------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-RETRY-015 | Retrying a failed run skips already-completed steps (idempotent resume from failure point) | ✅     |
| APP-AUTOMATION-RETRY-016 | Webhook trigger with deduplicationKey ignores duplicate payloads within the dedup window   | ✅     |
| APP-AUTOMATION-RETRY-017 | Manual replay from runs API creates a new run with a new runId (original run unchanged)    | ✅     |

### Implementation References

- **Trigger schema**: `src/domain/models/app/automations/trigger/webhook.ts`
- **Runs API**: `docs/user-stories/as-developer/automations/runs-api.md`

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-008: Interrupted Runs

**As a** developer,
**I want to** have runs that a server stop left unfinished closed and reported as failures,
**so that** a crash or a redeploy never leaves a run pretending to be in progress forever.

### Behavior

The queues that execute runs live in memory. When the server stops in the middle of a run — a crash, a redeploy, a killed container — nothing in the next process will ever finish that run, and without a sweep its row would say `running` (or `queued`) for good.

So when the server starts, it closes every run that is still `running` or `queued` and that started before this process did:

1. The run is marked **`failed`**, with the error `Interrupted: the server stopped during this run`. There is no separate status: an interrupted run is a failure, counted everywhere a failure is counted.
2. A restart is **one event**, so it sends **one email**: its subject names every automation that had a run interrupted, and its body gives each one a line with how many of its runs were interrupted. Interrupted runs of every trigger type are reported; a restart that interrupted nothing sends nothing. The email goes to the same people as any failure alert (see [Platform Failure Notifications](#us-automations-retry-and-failure-002-platform-failure-notifications)).
3. Two kinds of run are **left alone**: a run **waiting for an approval**, which is resumed from the database rather than from memory, and a run that still has a `waiting` row in the delayed-step store. That second guard is kept for a store nothing writes today — a `delay` step waits in memory and is never resumed after a restart — so in practice it spares no run.

4. A closed run keeps what its trigger's `history` level keeps once a run ends: `minimal` and `none` keep the row with its error, and neither its trigger data nor its steps.

5. **Several servers on one database.** A server holds each run it works on for a minute and renews that hold every fifteen seconds. Another server closes a run only once its hold lapsed: a run a live server still has under way is left to it, never failed, rolled back or announced, however long it runs (`-083`). A run no server holds is closed at the next boot, however recently it started: on SQLite every run an earlier life of the server left, on PostgreSQL a run recorded with no hold (`-084`). After a crash on PostgreSQL, a run the crashed server held is closed only once its hold lapses, within about a minute when a server starts after the crash, even on a server alone on its database: a booting server draws a new name each time and cannot tell its own dead earlier life from a live peer (`-086`). A graceful stop keeps what a run completed (`-085`).
6. **A server that died** leaves its runs to the others: the first sweep after a run's hold lapses closes it as interrupted, with the error above and one email, never as a run that took too long (`-086`).
7. **A server that lost a run** (another server cancelled or closed it) stops executing it: the run keeps the status the other server gave it, none of its later steps runs, and the records they would write are never written; its history lists those steps as skipped (`-087`).
8. **What an interrupted run shows.** A run's steps are recorded when it ends. A graceful stop ends its runs, so they keep the steps they completed (`-085`, `-088`). A crash ends nothing: a run its crashed server held shows its trigger (as its `history` level keeps it), its interruption error and no steps, while the records its completed steps wrote stay (`-086`). Likewise a run under way shows no steps until it ends. Recording each step as it completes is not promised: it would add a statement per step to every run, for a benefit seen only after a crash.
9. **A graceful stop** closes the server's own runs before it exits: each is interrupted as above, keeps the steps it completed, has its writes undone when its automation declares `onFailure: rollback`, and the operators get one email for the stop; the next boot finds nothing of them to close and sends nothing (`-088`). Runs waiting for an approval or a long wait are not touched.
10. **A server that stalled** without dying (a paused container, a host that slept, including a host that was suspended, a process blocked for longer than a hold) checks, before a run's next step, that it still holds that run, and stops it if another server closed it meanwhile, or if the next run of a one-at-a-time automation took its place: none of its later steps runs, a request to an outside service included, and the run keeps the status the other server gave it, whatever the stalled server writes of it late (`-089`). A step already under way when the server stalled may still finish. The check runs only when its last successful renewal is older than about 45 seconds, read on whichever of the server's two clocks shows more time passed: the one that stops while the host is suspended, and the one that does not. A run's clock starts when the run is admitted, so a host that slept between a run's admission and its first step checks before that first step too. A server whose renewals are on time asks the database nothing more for it (`-090`). When the check gets no answer (the database unreachable, a statement refused), the run's next step waits and the check is tried again after 1 s, 2 s, 4 s and 8 s, then every 15 s (one renewal interval); the wait ends when the run is cancelled, when the run's own timeout passes, or when the server stops. A run waiting through a long outage is closed by its timeout, and failing that by the stuck-run sweep once the database answers. A step already under way is never touched. These rules are held by unit tests, not end to end: a host suspend, a sleep before a run's first step and a database refusing one statement are not reproducible on demand.

The runs API lists runs in every status the engine writes, `queued` and `waiting-approval` included.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                        | Status |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-028 | A run left `running` by a previous process is marked failed as interrupted                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-RETRY-029 | A `queued` run from a previous process is marked failed as interrupted                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-RETRY-030 | A run waiting for approval is left untouched                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-RETRY-031 | A run with a pending delayed step is left untouched                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-RETRY-032 | Each interrupted run notifies admins                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-RETRY-033 | The runs API lists `queued` and `waiting-approval` runs without error                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-RETRY-050 | A restart that interrupts several runs sends one email, with one line per automation giving how many of its runs were interrupted                                                                                                                                                | ✅     |
| APP-AUTOMATION-RETRY-051 | An interrupted run keeps what its trigger's `history` level keeps: `minimal` and `none` keep the row with its error and neither trigger data nor steps, `full` keeps both, and a waiting run keeps both                                                                          | ✅     |
| APP-AUTOMATION-RETRY-052 | A `minimal` run under way when the server stops ends with its row alone, whether the stop closes it or the next boot does                                                                                                                                                        | ✅     |
| APP-AUTOMATION-RETRY-054 | A run closed by either sweep after its automation left the configuration keeps its row alone, since the level it was started under can no longer be read                                                                                                                         | ✅     |
| APP-AUTOMATION-RETRY-083 | A second server that boots on the same PostgreSQL database leaves alone a run the first server is working on, past the moment its hold would have lapsed had it not been renewed: it is never failed, rolled back or announced as interrupted, and the first server completes it | ✅     |
| APP-AUTOMATION-RETRY-084 | A run left running moments before its server stopped, with no server holding it (on SQLite any such run, on PostgreSQL one recorded with no hold), is closed as interrupted by the next boot, without waiting                                                                    | ✅     |
| APP-AUTOMATION-RETRY-085 | A run under way when its server stops gracefully keeps the steps it completed, and the record its completed step wrote                                                                                                                                                           | ✅     |
| APP-AUTOMATION-RETRY-086 | A run whose server died is closed as interrupted by the first sweep after its hold lapses, never earlier and never as timed out, and the operators are told once                                                                                                                 | ✅     |
| APP-AUTOMATION-RETRY-087 | A server whose run another server cancelled stops it: the run stays cancelled, none of its later steps runs and the record they would write is never written, and a run of the same automation started after it completes                                                        | ✅     |
| APP-AUTOMATION-RETRY-088 | A server stopped gracefully closes its own runs as interrupted before it exits: each keeps the steps it completed, a rollback automation's writes are undone, the operators are told once, and the next boot tells them nothing more                                             | ✅     |
| APP-AUTOMATION-RETRY-089 | A server that stalled past its hold, whose run another server closed as interrupted meanwhile, runs none of that run's later steps once it resumes: no request leaves for an outside service, no record is written, and the run stays interrupted                                | ✅     |
| APP-AUTOMATION-RETRY-090 | While a server renews its holds on time, moving a run from one step to the next asks the database nothing: a run of four steps costs what a run of one step costs, on PostgreSQL and SQLite                                                                                      | ✅     |

### Implementation References

- **E2E Spec**: `specs/automations/retry-and-failure/interrupted-runs.spec.ts`
- **Runs API status contract**: `src/domain/models/api/automations/automations.ts` (`runStatusSchema`)
- **Test trigger**: the specs run the sweep on demand through `POST /api/internal/automations/reap-interrupted` (which answers `{ interrupted: string[], stuck: string[] }` and also runs the [stuck-run sweep](#us-automations-retry-and-failure-010-stuck-run-sweep)), a route that answers 404 unless the request carries the `X-Internal-Scheduler-Token` header matching `INTERNAL_SCHEDULER_TOKEN` (unset in production, so the route does not exist there). One spec reboots the server instead, to exercise the sweep at boot.

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-009: Failure Alert Roll-up

**As a** developer,
**I want to** receive one email when an automation starts failing and one summary for the failures that follow,
**so that** an automation failing every minute does not bury the operators under sixty emails an hour.

### Behavior

1. The **first** final failure of an automation — `failed`, `exhausted` or `timed-out` — is emailed at once, as described in [Platform Failure Notifications](#us-automations-retry-and-failure-002-platform-failure-notifications).
2. Further final failures of the **same** automation within the next **60 minutes** are not emailed one by one. They are collected into an **hourly roll-up**.
3. The roll-up names each automation, how many **more** times it failed, its **last error**, and — if a run of it succeeded afterwards — **when it recovered**.
4. When there is nothing to roll up, **nothing is sent**.
5. The roll-up does **not** catch up after a restart: an hour the server was down sends no late summary. The immediate alert for each first failure has already gone out.
6. The hold-back holds when the run history **cannot be written** — a full disk, a read-only database file. A run that cannot be recorded **does not start**: its caller is answered a start failure, and the refused start counts as a failure of its automation. The server keeps its own count of recent failures per automation, so an automation called every few seconds still sends one email, saying its run could not be recorded, then one summary; the starts it held back are counted in the next roll-up.
7. The roll-up reads the hour that just ended on **SQLite and PostgreSQL alike**: failures from an earlier hour are never summarised again, and a recovery is only ever a success that completed after the last failure.

The roll-up goes to the same people as the immediate alert, and follows the same preference and environment variables.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                            | Status |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-034 | A second failure within the hour sends no immediate email                                                                                                            | ✅     |
| APP-AUTOMATION-RETRY-035 | The hourly roll-up lists each automation with its extra failure count and last error                                                                                 | ✅     |
| APP-AUTOMATION-RETRY-036 | The roll-up says when an automation recovered                                                                                                                        | ✅     |
| APP-AUTOMATION-RETRY-037 | No roll-up is sent when nothing failed after an immediate alert                                                                                                      | ✅     |
| APP-AUTOMATION-RETRY-038 | The roll-up trigger route answers 404 without the scheduler token                                                                                                    | ✅     |
| APP-AUTOMATION-RETRY-046 | When the run history cannot be written, a run never starts and its caller is answered a start failure, and repeated refused starts send one immediate email          | ✅     |
| APP-AUTOMATION-RETRY-047 | Starts refused while the run history cannot be written are counted in the next roll-up                                                                               | ✅     |
| APP-AUTOMATION-RETRY-048 | On SQLite, failures from two hours ago are not rolled up again                                                                                                       | ✅     |
| APP-AUTOMATION-RETRY-049 | On SQLite, a success before the last failure is never reported as a recovery                                                                                         | ✅     |
| APP-AUTOMATION-RETRY-056 | The roll-up says when an automation recovered even when its trigger keeps no history of a success (`history: none` or `minimal`), and never that it is still failing | ✅     |
| APP-AUTOMATION-RETRY-057 | A failure that was emailed at once is never also counted in a roll-up, however close it fell to an hour after the previous failure                                   | ✅     |
| APP-AUTOMATION-RETRY-058 | The roll-up email names the hour it covers, which ends when the roll-up runs, so consecutive roll-ups leave no gap and count no failure twice                        | ✅     |

### Implementation References

- **E2E Spec**: `specs/automations/retry-and-failure/failure-alert-roll-up.spec.ts`
- **Test trigger**: `POST /api/internal/notifications/automation-rollup` runs the hourly roll-up on demand and answers `{ sent, automations: [{ name, extraFailures, recoveredAt }] }`. Like the sweep route above, it answers 404 without the `X-Internal-Scheduler-Token` header.

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-010: Stuck Run Sweep

**As a** developer,
**I want to** have a run that stopped reporting progress closed as timed out,
**so that** a run the engine lost track of while the server kept running never shows `running` forever.

### Behavior

The boot sweep of [Interrupted Runs](#us-automations-retry-and-failure-008-interrupted-runs) handles runs a **previous** process left behind. A run can also be lost by the **current** process — a defect the run loop did not survive — and the timeout that should have ended it never fires.

1. Every **five minutes**, a sweep closes each run still `running` whose `startedAt` is older than its automation's timeout (the automation's `timeout`, or the default of [Timeout Handling](#us-automations-retry-and-failure-004-timeout-handling)) plus **60 seconds** of grace.
2. The run is marked **`timed-out`**, with the error `Timed out: the run exceeded its timeout and was closed by the sweep`, its completion time set to the sweep's instant.
3. Each closed run alerts the operators exactly like any other timeout (see [Platform Failure Notifications](#us-automations-retry-and-failure-002-platform-failure-notifications)), roll-up hold-back included.
4. A run waiting for an approval, a queued run, and a finished run are never touched.
5. A closed run keeps what its trigger's `history` level keeps once a run ends: `minimal` and `none` keep the row with its error, and neither its trigger data nor its steps.
6. Which process a row belongs to is decided by its **creation** time (the trigger instant), not its `startedAt`: a row created before this server started is the interrupted sweep's, a row created since is the stuck-run sweep's.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                       | Status |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-043 | A run left `running` past its timeout and a minute of grace is closed `timed-out` by the sweep, on demand through the trigger route, which answers `{ interrupted: string[], stuck: string[] }` | ✅     |
| APP-AUTOMATION-RETRY-053 | A run swept as stuck keeps what its trigger's `history` level keeps: `minimal` keeps the row with its error and neither trigger data nor steps, `full` keeps both                               | ✅     |

### Implementation References

- **E2E Spec**: `specs/automations/retry-and-failure/stuck-run-sweep.spec.ts`
- **Test trigger**: `POST /api/internal/automations/reap-interrupted` runs the interrupted sweep, then the stuck-run sweep, and answers `{ interrupted: string[], stuck: string[] }` — the ids each one closed. Like every internal trigger route, it answers 404 without the `X-Internal-Scheduler-Token` header.

---

## US-AUTOMATIONS-RETRY-AND-FAILURE-011: Undo Record Writes When a Run Fails

**As a** developer whose automations write several records before calling an outside service,
**I want to** have the record writes of a failed run undone, back to a point I mark as kept,
**so that** a run that fails halfway leaves no half-made invoice or half-moved stock behind, and a retry starts from clean tables.

### Overview

Make's Rollback error handler stops a scenario and reverts what its transactional modules did, and its Commit handler keeps them (Make's help centre, "Rollback error handler" and "Quick error handling reference"). A failed Sovrium run keeps every record its steps wrote. `onFailure: rollback` undoes them (DEC-1465):

- **What is undone**: every create, update and deletion a `record` step of the run made, including a code step's `context.actions` record writes, newest first, back to the start of the run or its last `flow/commit` step, on whatever table it wrote (a name with capitals and spaces, a table carrying lookups or counts). A created record is deleted for good when nothing points to it; an updated record gets back the stored values the step replaced (computed fields follow, JSON values come back as JSON); a deleted record is taken out of the trash. A record the run wrote more than once is given back as it was before the run: one it created and then deleted leaves no trace, live or in the trash, and one it changed and then deleted comes back with the values it had before the run.
- **When**: once the run ends `failed`, `timed-out` or `exhausted`, and before each retry attempt, so an attempt starts from the tables as they were. A rejected approval, a `flow/stop`, a cancellation and a `completed-with-errors` run keep their writes. A run interrupted by a stopped server is undone when the stuck-run sweep ends it. After a crash during the undo, at the next start or sweep: a run found ended with its writes not yet undone has them undone then, by one server only, so each write is undone once. Undoing before closing is promised only on the run's own road (its end, a retry); a sweep may close a run first and undo it after.
- **What is never undone**: emails, text messages, requests to outside services, files a `file` or `document` step wrote (a file a record step carries in its own value goes with the write, `APP-BUCKETS-LIFECYCLE-017`), writes a called automation made in its own run, writes made through the app's own address by an `http` step. The manual says so.
- **A record someone else wrote since is left as it is** (DEC-1470): a record is restored only when no one has written it since the run's write, judged for the whole record, so an undo never overwrites anybody's change. Also left: a created record another record now points to, a deleted record purged from the trash since (an account erasure included), and a record frozen by an approval. The run's error lists how many writes were undone and how many were left, by table and record id, never their values.
- **A file the run replaces waits for its end** (DEC-2099, point 17): a run that succeeds removes it then, by the ordinary rule of who may delete it; a run that is undone gives it back with the record's value. Until then it counts as named.
- **What the run kept to undo lasts as long as the run**: it is deleted when the run ends, however it ends (an operator's cancel included), and an account erasure deletes what any run kept about the records it removes.
- **The undo acts as the engine** restoring what this run did: it starts no record trigger, sends no outgoing webhook, does not count toward the record-event depth, and writes one activity entry per record, attributed to the run.
- **A replay of a rolled-back run** runs every step again, since the writes of the steps it would skip were undone.
- **Bounds**: at most `SOVRIUM_AUTOMATION_MAX_UNDO_WRITES` writes per run (1000 by default) and `SOVRIUM_AUTOMATION_MAX_UNDO_BYTES` of earlier values kept (10 MiB by default); a step that would pass either fails before writing, naming the variable.
- **`flow/commit`** keeps every write made before it; validate refuses it in an automation without `onFailure: rollback`, naming the step.

### Configuration

```yaml
automations:
  - name: invoice-order
    onFailure: rollback
    trigger: { type: webhook, method: POST }
    actions:
      - name: createInvoice
        type: record
        operator: create
        props:
          {
            table: invoices,
            data: { order: '{{trigger.data.order}}', total: '{{trigger.data.total}}' },
          }
      - name: reserveStock
        type: record
        operator: update
        props:
          {
            table: stock,
            id: '{{trigger.data.stockId}}',
            data: { reserved: '{{trigger.data.quantity}}' },
          }
      - name: chargeCard
        type: http
        operator: request
        props: { url: 'https://payments.example/charge', method: POST }
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                        | Status |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-RETRY-063 | A run with `onFailure: rollback` that creates an invoice and reserves stock, then fails calling the payment service, ends failed with the invoice gone and the stock as it was, its error counting two writes undone                                             | ✅     |
| APP-AUTOMATION-RETRY-064 | Without `onFailure`, the same failed run keeps both writes                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-RETRY-065 | A `flow/commit` step after the invoice keeps the invoice when the run later fails, while the stock written after it is restored                                                                                                                                  | ✅     |
| APP-AUTOMATION-RETRY-066 | Undoing starts no record trigger: an automation listening for deleted invoices does not run                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-RETRY-067 | A field an admin changed while the run waited keeps the admin's value, and the run's error counts one write left as it was, naming the table and record id                                                                                                       | ✅     |
| APP-AUTOMATION-RETRY-068 | With `retry.maxAttempts: 2`, each failed attempt's invoice is undone before the next, so an exhausted run leaves no invoice                                                                                                                                      | ✅     |
| APP-AUTOMATION-RETRY-069 | Validate refuses a `flow/commit` step in an automation without `onFailure: rollback`, naming the step                                                                                                                                                            | ✅     |
| APP-AUTOMATION-RETRY-070 | Replaying a rolled-back run runs every step again, so the invoice is created once more                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-RETRY-071 | Undo reaches a table whose name holds capitals and a space, and a table carrying a count field, so a failed run leaves both as they were                                                                                                                         | ✅     |
| APP-AUTOMATION-RETRY-072 | Undo restores a field a stored formula reads, and the formula follows, so the record is as it was                                                                                                                                                                | ✅     |
| APP-AUTOMATION-RETRY-073 | Undo gives a JSON field back the object it held, not a text copy of it                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-RETRY-074 | A record the run created that another record now points to is left, so the other record stays, and the run error names it                                                                                                                                        | ✅     |
| APP-AUTOMATION-RETRY-075 | Cancelling a waiting run keeps its writes and deletes what it kept to undo them                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-RETRY-076 | A record the run deleted that was then emptied from the trash is not brought back, and the run error names it as left                                                                                                                                            | ✅     |
| APP-AUTOMATION-RETRY-077 | Erasing an account deletes what a still running run kept to undo its writes to her records, and her record never comes back                                                                                                                                      | ✅     |
| APP-AUTOMATION-RETRY-091 | A rollback run found ended with its writes not yet undone has them undone by the next boot                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-RETRY-092 | A failed rollback run that deleted a record it had created earlier leaves no trace of it, and one it had updated earlier comes back as it was before the run, on PostgreSQL and SQLite                                                                           | ✅     |
| APP-AUTOMATION-RETRY-104 | A rollback run that replaces a record’s file keeps the one it replaced until it ends: a failed run gives the record back a file that still downloads, even when another record let it go meanwhile, and a run that succeeds removes it, on PostgreSQL and SQLite | ✅     |
| APP-AUTOMATION-RETRY-105 | Rollback runs that fail while others write have each of their writes undone, one whose undo the database stopped in favour of another write included, and nobody else’s write is touched, on both databases                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` (`onFailure`), `src/domain/models/app/automations/actions/flow/commit.ts`
- **Where a run ends and retries**: `src/application/use-cases/automations/run-automation.ts`
- **Record writes to journal**: the `record` action handlers under `src/application/use-cases/automations/action-handlers/record/`
- **E2E Spec**: `specs/automations/retry-and-failure/undo-record-writes-when-a-run.spec.ts`
- **Decision**: DEC-1465, amended by DEC-1470, DEC-1788 (an undo still owed after the run ended) and DEC-1789 (a record the run wrote more than once)

### Unit contracts (DEC-1470)

- **Relation**: the undo addresses `getPhysicalTableName` of the table the entry names (sanitised, the base relation of a view-backed table), never `sql.identifier` of the configured name.
- **Columns written**: the restoring `UPDATE` sets only stored columns the step wrote; generated columns, stored formulas, lookups, rollups, counts and AI outputs are never in its `SET` list (the comparison still reads them).
- **JSON binding**: a journalled object or array restored into a `json`, attachments or AI column is bound as JSON on PostgreSQL (`::jsonb`) and as JSON text on SQLite; a round trip through the journal and back compares equal.
- **Per-record comparison**: the record is restored only when every column the write changed still holds what it left, `updated_at` included; otherwise the whole record is left.
- **Deletion**: a journalled deletion keeps the record's id only; its undo clears the deletion when the row is still in the trash, and answers `left` when no row holds the id. No statement the undo builds is an `INSERT`. A deletion's undo never leaves the record judged "written since" by an earlier entry of the same run (DEC-1789): the run's own later writes, its deletion included, are the run's, so a record created then deleted is deleted for good and one updated then deleted gets its pre-run values back.
- **Create**: before deleting a created record the undo checks every relationship column and link table pointing to it; any reference answers `left`.
- **Terminal statuses**: every road that sets a terminal status (the run's end, an operator's cancel, a rejection settled outside the action loop, the stuck-run sweep, a discard, an erasure's cancel) deletes the run's journal rows, confidential runs included; the sweep undoes only when the automation still says `rollback`, and otherwise deletes without undoing.
- **Owed undo (DEC-1788)**: a sweep may write the terminal status before it undoes; a journal still found on an ended run is settled by the next sweep (boot or periodic), each entry claimed by one sweeper so each write is undone once, and a claim whose sweeper died is taken again later. Sweepers sharing one journal each write their own audit entry, and those entries' counts sum to the journal's size. The run's status is not rewritten and the operators are not told again. A run whose writes stay (`flow/stop`, a rejection, a cancel, `completed-with-errors`, a completed run) deletes its journal in the transaction that writes its end, so an ended run's journal always means an undo is owed.
- **Erasure**: the erasure's statements delete every `automation_run_writes` row whose (`table_name`, `record_id`) is a record it deletes or empties, whatever run holds it.
- **Order, bounds and counts**: `seq` allocated by the database, unique per run under parallel branches; the bound check and the append in one statement; an undone record emits its change to realtime subscribers; children a cascade soft-deleted with a deleted record are taken out of the trash with it; an undo interrupted and run again counts each write once.

### What the manual says

- Undo restores a record only when nobody has written it since the run did, judged for the whole record: it never overwrites someone else's change, even to a field the run did not touch.
- A record the run created is not deleted when another record now points to it; it is named in the run's error as left.
- A record the run deleted comes back only from the trash. Once it is purged, by an administrator, the trash's retention or an account erasure, it stays gone.
- A record frozen by an approval is left as it is and named in the run's error.
- Computed fields are not written by an undo: they follow from the values it restores.
