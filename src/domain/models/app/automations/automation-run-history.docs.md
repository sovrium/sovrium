# Run History & Pausing

> How long runs are kept, how much of each run a trigger keeps, confidential automations, and pausing.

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
        props: { to: hr@riverside.example, subject: Payroll, body: Ready. }
```

## Constraints on retention

- A daily sweep at 03:45, operator time, deletes ended runs older than the window and logs `[automation-run-retention] Deleted N run(s)…`. An unfinished run stays. `36500` keeps them for good, except a run a received email led to: it is also deleted after the trigger's `retentionDays`, 30 by default (**Inbound Email Retention**).
- The same sweep, also run after each start, empties the runs naming an erased person (**Who May Read a Run**), whatever the window, cancels a waiting one and logs `[automation-run-erasures] Emptied N run(s)…`. Replaying an emptied run answers `409`, with new `triggerData` too: trigger the automation again.
- Any other value stops the start, naming the variable.
- A run keeps the body that started it up to 64 KiB of JSON; past that, `{ "truncated": true, "bytes": <size> }`, which a replay without new `triggerData` replays.

## Constraints on runs that open an account

- The password reads `***`. A failed, timed-out or cancelled run keeps it in the database alone, to replay, until the window ends. A second password no step uses is shown once the run completes: send one.
- When a script, an agent, a called automation or a step that renames the password opens the account, every text and number that started the run reads `***` until the account is open. An email address stays readable under a name that ends with `email` or `mail` (`work_email`), or where the configuration uses it as an address: never make one a password. A run cut short, that failed before the account was open, or recorded before 0.52.0 stays that way.
- A run that can open an account shows `***` for every text, its error and approval request included, when its starting data is not kept: a body over 64 KiB, `history: minimal` or `none`, or a run recorded before 0.52.0 without it. Send large files apart. A `minimal` run with a smaller body keeps its error, the password hidden.
- The failure email, an approval request and its emails, what an `automation-failure` automation receives and the answer to whoever starts or replays the run show what its page does. A run started by another run hides what that one hides.
- Runs recorded before 0.52.0 are judged by the configurations recorded at each start. Where the log says `[boot-ledger] capture skipped`, one of that time can be shown whole: change its password.
- Searching by failure text finds no run by a password shown as `***`.
- The runs of an automation that opens no account are read whole, unless another run started them.

## Constraints on `history`

- `full` (default): every step and value. `minimal`: status, trigger, timings, error. `none`: nothing unless it fails.
- A `minimal` or `none` run is replayed only with new `triggerData`, sent by an admin; without it, `409`.
- With no `history`, a webhook run that only read records and answered through `webhook/response` is counted per hour, not stored, once it succeeds, unless it was answered `202` (it outlasted its caller). Set `history: full` to investigate.
- Kept anyway: a run that fails, writes, sends, calls a connection or automation, asks an AI, or reveals a write-only value.
- A `none` run whose agent holds a call for approval keeps its row, without data or steps, until the first daily sweep after the call is answered or expires. Switching to `none` removes no run already kept.

## Constraints on `confidential`

- A failed step reads `Withheld: this automation keeps its run data confidential.` To see why, run that step on the host: `sovrium automations test export-payroll --step notify --input payroll.json`.
- The failure email and the `automation-failure` payload carry the withheld note; a code step prints nothing to the server log. A synchronous webhook caller still gets the computed answer.
- Not replayable without new `triggerData` (`409`); `sovrium automations test --from-run` refuses it. A run it starts through `automation/call`, and its replays, are confidential too.
- Pausing by hand or after repeated failures: **Pausing Automations**.

## Prove it live

Make `notify` fail once: the run detail shows `Withheld: …` instead of the error.
