# Upgrade to 0.48: automation step keys removed

> The automation step keys Sovrium 0.48 removes: queue sizes, call waiting and timeouts, retry delays and strategies, and retries or timeouts on steps that run in memory.

Use when the person asks: "retry.delayMs is refused since 0.48", "waitForCompletion is refused on my automation/call step", "how do I set the retry delay now?".

## Operation

No operation ships for this yet: delete or move each key where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: call and queue steps

| Removed                                                | Replace with                                                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `props.maxQueueSize` on a `delay/queue` step           | Nothing: it was never enforced, since the step waits its `interval` inside one run. Delete the key. |
| `props.waitForCompletion` on an `automation/call` step | `mode`: `sync` (the default) waits for the called automation, `async` starts it and moves on.       |
| `props.timeout` on an `automation/call` step           | The step-level `timeout`, written beside `props`.                                                   |

## Upgrading from 0.47 to 0.48: retries

| Removed                                     | Replace with                                                                                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `retry.delayMs` on an automation or a step  | Nothing: each retry waits a random share of one, two, four… up to sixty seconds (exponential backoff with full jitter), or exactly the `Retry-After` a busy service names. Keep `maxAttempts`. |
| `retry.strategy` on an automation or a step | Nothing: every retry follows exponential backoff with full jitter. Keep `maxAttempts`.                                                                                                         |

## Upgrading from 0.47 to 0.48: steps that run in memory

| Removed                                                                                                                           | Replace with                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `retry` on a step that runs in memory (`date`, `data`, `crypto`, `flow`, `filter/continue`, `path/branch`, `automation/return`)   | Nothing: such a step cannot fail transiently. Delete the key; `continueOnError` still applies.              |
| `timeout` on a step that runs in memory (`date`, `data`, `crypto`, `flow`, `filter/continue`, `path/branch`, `automation/return`) | Nothing: such a step waits on nothing. Delete the key; the automation's own `timeout` still bounds the run. |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.
