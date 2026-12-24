# Environment Variables: Read Models and This Computer

> How many `code` read models run at once, and whether automation steps may act on the machine Sovrium runs on.

Use when the person asks: "the dashboard answers 503 under load", "let the automation print on this computer", "keep the laptop awake during the nightly export", "never let automations touch this server".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at boot. No config key switches the `computer` steps on.

## Config

```bash
SOVRIUM_CODE_READ_MODEL_CONCURRENCY=8
SOVRIUM_COMPUTER_ACCESS=on
```

## Variables

- `SOVRIUM_CODE_READ_MODEL_CONCURRENCY` (the CPU cores, at least `2`): most `code` read-model runs the instance runs at once, a whole number from 1 to 1024.
- `SOVRIUM_COMPUTER_ACCESS` (`on` in the desktop app, `off` on a server): `on` or `off`, any letter case. The `computer` steps act on the machine Sovrium runs on (see **Computer Actions**).
- `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS` (`14400000`, 4 hours): most a run holds the machine awake in total, in ms.

## Constraints

- Only `code` read models take a slot; a `query` read model takes none.
- A read that finds every slot taken waits at most 2 seconds, oldest first, in a queue of four reads per slot, then gets `503` with `Retry-After: 2`.
- One caller (an API key, else an account) holds at most 4 runs and a visitor's address 2; past that share a read gets `429` with `Retry-After: 1`. Visitors together hold at most half the slots.
- A refused read never ran and leaves no run in the history.
- With computer access off, a `computer` step fails `computer_unavailable`. Another value than `on` or `off` refuses the boot.
- A `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS` that is not a positive whole number refuses the boot.
- Run length and steps: **Env Vars: Automation Limits**.

## Prove it live

On a server left at the default, run an automation with a `computer` step: it fails `computer_unavailable`. With `SOVRIUM_COMPUTER_ACCESS=on` and a restart, the same step runs.
