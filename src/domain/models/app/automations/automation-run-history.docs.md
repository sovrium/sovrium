# Run History & Pausing

> How long runs are kept, how much of each run a trigger keeps, confidential automations, and pausing an automation by hand or after repeated failures.

An ended run is kept 90 days. A busy trigger can keep less, a confidential automation keeps no values, and an operator can pause an automation without touching the config.

```bash
SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=30 # 1 to 36500; unset is 90
```

## How long runs are kept

A daily sweep at 03:45, operator time, deletes ended runs older than the window. A run still queued, running or waiting is never deleted. Set `36500` to keep runs as long as the server lives.

:::details Limits

- A value that is not a whole number from 1 to 36500 stops the server at start, naming the variable.
- A run keeps the body that started it up to 64 KiB of JSON. Past that, the history keeps `{ "truncated": true, "bytes": <size> }`, and a replay without new `triggerData` replays that marker.
- Each sweep logs one line: `[automation-run-retention] Deleted N run(s)…`.

:::

## `history` on a trigger

`history` sets how much of each run a trigger keeps:

```yaml
triggers:
  - { type: webhook, method: POST, history: minimal } # status, trigger, timings, error
  - { type: cron, expression: '* * * * *', history: none } # nothing unless it fails
  - { type: manual } # full, the default: every step and value
```

:::details What a lighter history changes

- A `minimal` or `none` run cannot be replayed with its own data: a replay without `triggerData` is refused with `409`. An admin can send new `triggerData`.
- With no `history` declared, a webhook run that only read records and answered through `webhook/response` is counted per hour, not stored, once it succeeds. Set `history: full` to keep each one while you investigate.
- Kept anyway: a run that fails, writes, sends, calls a connection or another automation, asks an AI, or reveals a write-only value.
- Once a `minimal` run succeeds, nothing of what it read stays, so its history grows by one small row per run. A `minimal` run that fails keeps its error, so it keeps what an account erasure needs to find it, and so does a run waiting on an approval or a delay until it ends.

:::

## Confidential automations

`confidential: true` keeps each run's outline (status, trigger, step names and timings) and none of its values.

```yaml
automations:
  - name: export-payroll
    confidential: true
    trigger: { type: cron, expression: '0 6 1 * *' }
```

A failed step reads `Withheld: this automation keeps its run data confidential.` To see why it failed, run that step on the host with your own data:

```bash
sovrium automations test export-payroll --step build-file --input payroll.json
```

:::details What a confidential run changes

- The failure email and the `automation-failure` payload carry the withheld note. A code step prints nothing to the server log.
- A synchronous webhook caller still gets the answer the run computed.
- It cannot be replayed without new `triggerData` (`409`), and `sovrium automations test --from-run` refuses it.
- A run it starts through `automation/call`, and a replay of it, are confidential too.

:::

## Pausing an automation

An operator pauses an automation from the console's automations page. It starts no new run until resumed; runs in progress finish. The pause survives a restart, and the other alert recipients get an email naming who did it.

```bash
SOVRIUM_AUTOMATION_AUTOPAUSE=3 # pause after 3 failed runs in a row; unset never pauses
```

A run counts as failed when it ends `failed`, `exhausted` or `timed-out`. **Resume** lifts an automatic pause and restarts the count.

:::details How an automatic pause shows

- The console marks it automatic, and the alert recipients get an email naming the automation and the failure count.
- The audit log records `automation.auto_paused`. In `GET /api/admin/automations`, `reason` reads `consecutive-failures`, or `null` for an operator's pause.
- A skipped or cancelled run neither breaks nor extends the streak.
- An automation disabled in the config cannot be paused or resumed.

:::

## Related reading

- **Automation Runs**: inspecting, replaying and cancelling a run.
- **Retry & Failure Handling**: retries, timeouts and the `automation-failure` trigger.
