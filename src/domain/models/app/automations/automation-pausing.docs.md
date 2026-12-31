# Pausing Automations

> Stop an automation from starting new runs without changing the config, by hand from the console or automatically after repeated failures.

Use when the person asks: "pause the newsletter automation", "stop it while I fix the API key", "turn off an automation that keeps failing", "why did my automation stop running?".

## Operation

No operation ships for this: an operator pauses from the console's automations page. The automatic pause is the operator's environment variable:

```bash
SOVRIUM_AUTOMATION_AUTOPAUSE=3 # pause after 3 failed runs in a row; unset never pauses
```

## Constraints

- A paused automation starts no new run until resumed; runs in progress finish. The pause survives a restart, and the other alert recipients get an email naming who paused it.
- A run counts as failed when it ends `failed`, `exhausted` or `timed-out`. A skipped or cancelled run neither breaks nor extends the streak.
- **Resume** lifts an automatic pause and restarts the count.
- An automatic pause is marked automatic in the console, and the alert recipients get an email naming the automation and the failure count.
- The audit log records `automation.auto_paused`. In `GET /api/admin/automations`, `reason` reads `consecutive-failures`, or `null` for an operator's pause.
- An automation disabled in the config (`enabled: false`) cannot be paused or resumed: switching it off in the config is the other way to stop it.
- Inspecting, replaying and cancelling runs: **Automation Runs**. Retries and timeouts: **Retry & Failure Handling**.

## Prove it live

With `SOVRIUM_AUTOMATION_AUTOPAUSE=3`, let a webhook automation fail three times: `GET /api/admin/automations` shows it paused with `reason: consecutive-failures`, and a fourth call starts no run.
