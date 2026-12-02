# Environment Variables: Automation Limits

> How long an automation run may last, how much work and data one run may hold, and how many emails and text messages an automation sends. The operator sets these per instance; an app's config cannot raise them.

Every variable is optional and read at boot. A value outside its range refuses to start the server, naming the variable and the value. A run under way keeps the value the server started with.

```bash
SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS=1800000   # 30 minutes for runs with no timeout of their own
SOVRIUM_AUTOMATION_SMS_PER_HOUR=0               # this instance sends no text messages
```

| Variable                                      | Default                     | Description                                                                                                                                                                                                                                                                   |
| --------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS`       | `900000`                    | How long a run of an automation that sets no `timeout` may execute, in milliseconds, 1000 to 3600000                                                                                                                                                                          |
| `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS`       | `90`                        | How many days an ended automation run is kept, 1 to 36500; `36500` keeps a century                                                                                                                                                                                            |
| `SOVRIUM_AUTOMATION_HELD_RUN_DAYS`            | `7`                         | How many days a run flood protection held waits to be released before the hourly sweep discards it, 1 to 90                                                                                                                                                                   |
| `SOVRIUM_AUTOMATION_MAX_RUN_STEPS`            | `100000`                    | The most step executions one automation run may perform, nested and repeated steps included, 10 to 10000000. A run that reaches it fails, naming the step it stopped at                                                                                                       |
| `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`    | `33554432`                  | The largest output one step may produce, measured as JSON (32 MiB), 65536 to 268435456. A step past it fails, naming the bound; a loop stops at the iteration that passes it                                                                                                  |
| `SOVRIUM_AUTOMATION_MAX_UNDO_WRITES`          | `1000`                      | The most record writes one run of an automation with `onFailure: rollback` keeps to undo, a bulk step counting each record, 1 to 100000. The write that would pass it fails its step before writing, naming the variable                                                      |
| `SOVRIUM_AUTOMATION_MAX_UNDO_BYTES`           | `10485760`                  | The most bytes of record values such a run keeps to undo, measured as JSON (10 MiB), 1024 to 1073741824. The write that would pass it fails its step before writing, naming the variable                                                                                      |
| `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` | `200`                       | The most approval emails one automation sends in any 60 minutes, 0 to 1000000; 0 sends none. Requests beyond it are created and answered in the app, without email                                                                                                            |
| `SOVRIUM_AUTOMATION_SMS_PER_HOUR`             | `50`                        | The most text messages one automation sends in any 60 minutes, 0 to 100000; 0 sends none. A step whose recipients would pass it sends none and fails, naming the variable                                                                                                     |
| `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES`       | `104857600`                 | The largest file one `transfer` step moves (100 MiB), 1024 to 268435456 (256 MiB). A download fails as its bytes pass it and nothing of it is kept, and is held in memory while it is stored (about twice its size at its peak); a larger upload is refused before connecting |
| `SOVRIUM_EMAIL_INBOUND_MAX_BYTES`             | `10485760`                  | The largest message an email trigger's relay accepts (10 MiB), 1024 to 26214400 (25 MiB). A larger one is answered `413`, read no further than the bound                                                                                                                      |
| `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES`  | `5242880`                   | The largest attachment of a received message that is stored (5 MiB), 1024 to 26214400 (25 MiB). A larger one is listed `too-large` and not stored; the message still starts its run                                                                                           |
| `SOVRIUM_CODE_READ_MODEL_CONCURRENCY`         | the CPU cores, at least `2` | The most `code` read-model runs the instance runs at once, a whole number from 1 to 1024. A read that finds every one taken waits at most 2 seconds, then is answered `503` with `Retry-After`                                                                                |

Retention and the per-trigger `history` setting are in **Automation Runs**.

:::details How a run meets each limit

- **Timeout.** A run stops as `timed-out` after `SOVRIUM_AUTOMATION_DEFAULT_TIMEOUT_MS`. Only active execution counts, not the wait for a concurrency slot. Every five minutes, a sweep closes any run still marked running a minute past its timeout, and alerts it like any timeout.
- **Step count.** `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` counts every step executed: each loop or branch body action, each jump back, and what a resumed run did before its pause. The step that would pass it does not run. A run started through `automation/call` has its own count.
- **Step output.** A step past `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES` keeps none of its output and hands nothing on. `continueOnError` treats it as any failure. A loop fails at the iteration that passes the bound.
- **Approval emails.** `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` counts one email per recipient. Past it, the server logs a warning naming the automation and the variable.
- **Code read models.** `SOVRIUM_CODE_READ_MODEL_CONCURRENCY` counts only `code` read models; a `query` read model takes no slot. A read waits at most 2 seconds, oldest first, in a queue of four reads per slot, then gets `503` with `Retry-After: 2`. One caller (an API key, else an account) holds at most 4 runs and a visitor's address 2; past that share a read gets `429` with `Retry-After: 1`. Visitors together hold at most half the slots. A refused read never ran and leaves no run in the history.

:::
