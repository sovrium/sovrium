# Run History & Pausing

> How long runs are kept, how much of each run a trigger keeps, confidential automations, and pausing an automation by hand or after repeated failures.

Use when the person asks: "keep the automation history for a year", "the payroll export shouldn't store salaries", "the history is filling up with the every-minute job", "how long do you keep runs?".

## Operation

No operation ships for this yet: edit the config below; the retention window is the operator's `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` (1 to 36500; unset is 90).

## Config

```yaml
automations:
  - name: export-payroll
    confidential: true # keep the outline, none of the values
    trigger: { type: cron, expression: '0 6 1 * *', history: minimal } # full, minimal or none
    actions:
      - name: notify
        type: email
        operator: send
        props: { to: hr@riverside.studio, subject: Payroll, body: Ready. }
```

## Constraints on retention

- A daily sweep at 03:45, operator time, deletes ended runs older than the window and logs `[automation-run-retention] Deleted N run(s)…`. A run still queued, running or waiting is never deleted. `36500` keeps runs as long as the server lives.
- A value that is not a whole number from 1 to 36500 stops the server at start, naming the variable.
- A run keeps the body that started it up to 64 KiB of JSON; past that, `{ "truncated": true, "bytes": <size> }`, which a replay without new `triggerData` replays.

## Constraints on `history`

- `full` (default): every step and value. `minimal`: status, trigger, timings, error. `none`: nothing unless it fails.
- A `minimal` or `none` run cannot be replayed with its own data: without `triggerData`, `409`. An admin can send new `triggerData`.
- With no `history`, a webhook run that only read records and answered through `webhook/response` is counted per hour, not stored, once it succeeds. A run answered `202` (it outlasted its caller) is stored. Set `history: full` while investigating.
- Kept anyway: a run that fails, writes, sends, calls a connection or automation, asks an AI, or reveals a write-only value. A failing `minimal` run keeps its error, so an account erasure can find it, as does one waiting on an approval or delay.

## Constraints on `confidential`

- A failed step reads `Withheld: this automation keeps its run data confidential.` To see why, run that step on the host: `sovrium automations test export-payroll --step notify --input payroll.json`.
- The failure email and the `automation-failure` payload carry the withheld note; a code step prints nothing to the server log. A synchronous webhook caller still gets the computed answer.
- Not replayable without new `triggerData` (`409`); `sovrium automations test --from-run` refuses it. A run it starts through `automation/call`, and its replays, are confidential too.
- Pausing by hand or after repeated failures: **Pausing Automations**.

## Prove it live

Make `notify` fail once: the run detail shows `Withheld: …` instead of the error, and the run history keeps it for the retention window.
