# Retry & Failure Handling

> Retry policies, the two timeout scopes, continuing past a failed step, the dead letter, and what a replay runs again.

Retry transient failures with backoff, fence a runaway step with a timeout, undo a failed run's writes, and route an exhausted run to a handler.

```yaml
env:
  - { key: INVENTORY_API, description: Base URL of the inventory service, secret: false }

automations:
  - name: sync-inventory
    trigger: { type: cron, expression: '0 * * * *' }
    retry: { maxAttempts: 5 }
    actions:
      - name: pull
        type: http
        operator: get
        props: { url: $env.INVENTORY_API }
        retry: { maxAttempts: 3 } # overrides the automation's for this step
```

## Retry policy

A `retry` block covers the whole run at the automation level, or one step at the action level. `maxAttempts` (1 to 10), counting the first attempt, is its only key.

:::details What is retried

- The wait before attempt `n` is random, up to one second before the second, two before the third, at most sixty.
- A network error, a timeout, and a `408`, `429` or `5xx` answer, from an `http` step or from a provider an `ai` step calls.
- Any other `4xx` fails the step at once, and the run ends `failed` rather than `exhausted`. Fix the request or the credential.
- A `429` or `503` with `Retry-After` (seconds or an HTTP date) waits exactly that long. A wait that would end after the run's timeout fails the step at once, and the run ends `failed`.
- `SOVRIUM_DEV_RETRY_DELAY=max` makes a development server wait the whole bound of every retry, so a test can measure it. A deployed instance refuses the variable.

:::

<!-- sovrium:options RetryConfigSchema -->

## Timeouts

| Scope            | Where                  | Effect                                                           |
| ---------------- | ---------------------- | ---------------------------------------------------------------- |
| Automation       | `automation.timeout`   | Caps total run time; on expiry the run is marked `timed-out`     |
| Action           | `action.timeout`       | Caps one step, with `retry` and `continueOnError` still applying |
| Action, internal | `action.props.timeout` | A per-type fence, for instance on an HTTP call or a code step    |

`automation.timeout` accepts 1000 to 3600000 milliseconds, and `action.timeout` 1000 to 900000. Without one, a run gets 15 minutes. `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS` changes that default for every automation that sets none.

A `timed-out` run keeps the steps that finished, with their output, and lists the rest as `skipped`.

:::details What the timeout counts

- A step that runs in memory (a `date`, `data`, `crypto` or `flow` operator, `filter/continue`, `path/branch`, `automation/return`) takes neither `retry` nor `timeout`, which are refused there. `continueOnError` still applies.
- Only execution. Time queued for a concurrency slot and time waiting on an approval are not counted, and `durationMs` starts when the run leaves the queue.
- Every five minutes, a run still `running` past its timeout plus one minute is closed as `timed-out` with `Timed out: the run exceeded its timeout and was closed by the sweep`.

:::

## Continuing past a failure

`continueOnError: true` lets the following actions run after this one fails. The run finishes `completed-with-errors`. Inside a `path` or a `loop`, the next action of the path or item runs.

```yaml
- name: bestEffortLog
  type: analytics
  operator: track
  continueOnError: true # telemetry: a failure changes nothing downstream
  props: { event: order.created, properties: { id: '{{trigger.data.id}}' } }
```

Keep it for steps like telemetry or a courtesy notification. A write a later step reads is not one.

## The dead letter

A run that fails after its last attempt reads `exhausted`, with each attempt's time, error and stack trace. The `automation-failure` trigger then fires with that history, so one automation can handle every failure.

A failure handler with `enabled: false` does not run. A `timed-out` run is never passed to a handler; it reaches the operator alert email instead.

## The operator alert email

Sovrium emails the people who operate the instance when a run fails after its last retry, times out, or is interrupted by a restart. Nothing in the config switches it on.

```text
[acme-ops] Automation failed: nightly-sync
```

It reaches every admin-tier account that left **Automation alerts** on in its profile (`/_admin/profile`), and every address in `SOVRIUM_NOTIFY_TO` (comma-separated). An app with no `auth:` block emails only that list. `SOVRIUM_NOTIFY_AUTOMATIONS=off` silences it; your handlers still run.

The body names the automation, the error and the time. With `BASE_URL` set, it links to the console's automations page; without it, it prints the run id.

:::details What the email leaves out

- The error is cut to its first line and 200 characters, with database values and connection passwords masked. The full error is in the run history.
- A run skipped because a connection it needs is not configured is not a failure and sends nothing.
- With no SMTP host set, the alert is written to the log instead of sent.

:::

### One email, then one summary an hour

An automation's first failure is emailed at once. Its further failures within the hour are held back and listed in one summary email: how many more, the last error, and whether a later run recovered. A failure more than an hour after the previous one is emailed at once again.

To wait until failures last, set `notify` on the automation:

```yaml
automations:
  - name: poll-orders
    notify: { afterConsecutiveFailures: 3 } # email only after three failed runs in a row
    trigger: { type: cron, expression: '* * * * *' }
    actions:
      - { name: pull, type: http, operator: get, props: { url: 'https://shop.example/orders' } }
```

:::details How the failure count resets

- A run that completes resets it. A run that completes with errors does not, and an interrupted run neither counts nor resets.
- Under `history: none`, a success keeps no row, so it does not reset the count.

:::

## Replaying a partial failure

A replay reruns the failed step and every step after it; completed steps keep their output and never run again. The failed step runs twice, so make a step that can fail halfway safe to run again. See **Automation Runs** for what a replay refuses.

## Undoing a failed run's record writes

`onFailure: rollback` undoes, newest first, the record writes a run made since it started or since its last `flow/commit` step. It runs when the run fails, times out or is exhausted, and before each retry.

```yaml
automations:
  - name: invoice-order
    onFailure: rollback
    trigger: { type: webhook, method: POST }
    actions:
      - name: createInvoice
        type: record
        operator: create
        props: { table: invoices, data: { order: '{{trigger.data.order}}' } }
      - name: keepInvoice
        type: flow
        operator: commit # writes above this line are kept
        props: {}
      - name: reserveStock
        type: record
        operator: update
        props: { table: stock, id: '{{trigger.data.stockId}}', data: { reserved: 1 } }
      - name: chargeCard
        type: http
        operator: request
        props: { url: 'https://payments.example/charge', method: POST }
```

A failed charge keeps the invoice and gives the stock back its earlier value. A created record is deleted, an updated one gets its old values back, and a deleted one comes back from the trash. The run's error ends with a line such as `2 record writes undone, 1 left as it was: stock 12`.

:::details What is never undone

- Emails, requests, files and writes made by called automations. A replay of a rolled-back run runs every step again, so it resends them.
- A record someone else wrote after the run, even another field: the whole record is left as it is.
- A record another record now points to, a purged record, and a record the database refuses to change.
- A rejected approval, a `status: error` stop, a cancellation and a run that completed with errors keep their writes.

:::

:::details Limits

- Undo is not a transaction: other readers see the writes until they are undone.
- `SOVRIUM_AUTOMATION_MAX_UNDO_WRITES` (1000 per run) and `SOVRIUM_AUTOMATION_MAX_UNDO_BYTES` (10 MiB per run) bound what a run keeps. The write past either fails its step, naming the variable.
- A `flow/commit` step in an automation without `onFailure: rollback` is refused at validation.

:::

## Duplicate triggers

A webhook trigger's `deduplicationKey` (a template over the payload) and `deduplicationWindow` (seconds) drop a second run started by the same payload. With replay, that makes at-least-once delivery safe to accept.

## Related reading

- **Automation Runs**: run statuses, replay and cancel.
- **Run History & Pausing**: automatic pausing after repeated failures.
