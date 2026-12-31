# Retry & Failure Handling

> Retry policies, the two timeout scopes, continuing past a failed step, the dead letter, and what a replay runs again.

Use when the person asks: "retry if the API is down", "the sync hangs forever, stop it after a minute", "keep going even if the log step fails", "handle failures in one place".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: INVENTORY_API, description: Base URL of the inventory service, secret: false }]
automations:
  - name: sync-inventory
    trigger: { type: cron, expression: '0 * * * *' }
    retry: { maxAttempts: 5 } # the whole run
    timeout: 120000 # milliseconds for the run
    actions:
      - name: pull
        type: http
        operator: get
        props: { url: $env.INVENTORY_API }
        retry: { maxAttempts: 3 } # overrides the automation's for this step
        timeout: 30000
      - name: courtesyNote
        type: email
        operator: send
        continueOnError: true # a failure here changes nothing downstream
        props: { to: ops@riverside.example, subject: Synced, body: Done. }
```

<!-- sovrium:options RetryConfigSchema -->

## Constraints on retry

- `maxAttempts` (1 to 10, counting the first attempt) is the only key: at the automation level for the run, at the action level for one step.
- The wait before attempt `n` is random, up to one second before the second, two before the third, at most sixty.
- Retried: a network error, a timeout, and a `408`, `429` or `5xx` answer from an `http` step or an `ai` step's provider. Any other `4xx` fails the step at once and the run ends `failed`, not `exhausted`: fix the request or the credential.
- A `429` or `503` with `Retry-After` (seconds or an HTTP date) waits exactly that long; a wait ending after the run's timeout fails the step at once.
- `SOVRIUM_DEV_RETRY_DELAY=max` makes a development server wait every retry's whole bound; a deployed instance refuses it.
- A replay reruns the failed step and every step after it, so the failed step runs twice: make a step that can fail halfway safe to run again (**Replaying and Cancelling Runs**).
- A webhook's `deduplicationKey` and `deduplicationWindow` (seconds) drop a second run started by the same payload, making at-least-once delivery safe.

## Constraints on timeouts

- `automation.timeout`: 1000 to 3600000 ms, the whole run, ending `timed-out`. `action.timeout`: 1000 to 900000 ms, one step, with `retry` and `continueOnError` still applying. `action.props.timeout`: a per-type fence (an HTTP call, a code step).
- Without one, 15 minutes; `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS` changes that default.
- Refused: `retry` or `timeout` on an in-memory step (a `date`, `data`, `crypto` or `flow` operator, `filter/continue`, `path/branch`, `automation/return`). `continueOnError` still applies there.
- Only execution counts: time queued for a slot or waiting on an approval does not, and `durationMs` starts when the run leaves the queue.
- A `timed-out` run keeps the finished steps and their output, the rest `skipped`. Every five minutes, a run still `running` past its timeout plus one minute is closed `timed-out` with `Timed out: the run exceeded its timeout and was closed by the sweep`.

## Constraints on failures

- `continueOnError: true` runs the next actions after a failure; the run ends `completed-with-errors`. Inside a `path` or `loop`, the next action of the path or item runs. Keep it for telemetry or a courtesy notice, never a write a later step reads.
- After its last attempt a run reads `exhausted` with each attempt's time, error and stack trace, and the `automation-failure` trigger fires with the run's id, its last error and the number of attempts (**Called and Failure Triggers**). A handler with `enabled: false` does not run. A `timed-out` run never reaches a handler, only the operator email (**Failure Alert Emails**).
- Undoing the writes of a failed run: **Undoing a Failed Run's Writes**.

## Prove it live

Point `INVENTORY_API` at an address answering `503`: the run detail lists three attempts on `pull`, and the run ends `exhausted`.
