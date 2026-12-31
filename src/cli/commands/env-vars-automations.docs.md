# Environment Variables: Automation Limits

> How long an automation run may last, how much work and data one run may hold, how long ended runs are kept. The operator sets these per instance; an app's config cannot raise them.

Use when the person asks: "my import automation stops after 15 minutes", "keep the run history for a year", "the loop failed at step 100000", "a step's output is too big".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment. Every variable is optional and read at boot.

## Config

```bash
SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS=1800000   # 30 minutes for runs with no timeout of their own
SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=365
```

## Variables

- `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS` (`900000`): how long a run of an automation that sets no `timeout` may execute, in milliseconds, 1000 to 3600000.
- `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS` (`90`): how many days an ended run is kept, 1 to 36500; `36500` keeps a century. A run a received email led to is also deleted after the trigger's `retentionDays` (30 by default).
- `SOVRIUM_AUTOMATION_HELD_RUN_DAYS` (`7`): how many days a run flood protection held waits to be released before the hourly sweep discards it, 1 to 90.
- `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` (`100000`): most step executions one run may perform, nested and repeated steps included, 10 to 10000000.
- `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` (`33554432`, 32 MiB): largest output one step may produce, measured as JSON, 65536 to 268435456.
- `SOVRIUM_AUTOMATION_MAX_UNDO_WRITES` (`1000`): most record writes one run of an automation with `onFailure: rollback` keeps to undo, a bulk step counting each record, 1 to 100000.
- `SOVRIUM_AUTOMATION_MAX_UNDO_BYTES` (`10485760`, 10 MiB): most bytes of record values such a run keeps to undo, measured as JSON, 1024 to 1073741824.

## Constraints

- A value outside its range refuses to start the server, naming the variable and the value. A run under way keeps the value the server started with.
- A run stops as `timed-out` after its timeout. Only active execution counts, not the wait for a concurrency slot. Every five minutes, a sweep closes any run still marked running a minute past its timeout, and alerts it like any timeout.
- The step count covers every step executed: each loop or branch body action, each jump back, and what a resumed run did before its pause. The step that would pass it does not run; the run fails, naming the step it stopped at. A run started through `automation/call` has its own count.
- A step past the output bound fails, naming the bound, keeps none of its output and hands nothing on. `continueOnError` treats it as any failure. A loop fails at the iteration that passes it.
- The write that would pass an undo bound fails its step before writing, naming the variable.
- Retention and the per-trigger `history` setting are in **Automation Runs**. Emails, text messages and file sizes: **Env Vars: Automation Sending**. Read models and this computer: **Env Vars: Read Models and Computer**.

## Prove it live

Restart with `SOVRIUM_AUTOMATION_MAX_RUN_STEPS=10` and run an automation that loops over 20 records: the run fails, naming the step it stopped at.
