# Releasing Held Automation Runs

> List the runs an automation's flood protection held, then run them in order or discard them, from the shell.

Use when the person asks: "the signup automation stopped sending, some runs are on hold", "let the held runs go through", "throw away the runs that piled up during the spam wave".

## Operation

The person's AI runs it on the host, next to the database:

```bash
sovrium automations held new-signup            # list the held runs, oldest first
sovrium automations held new-signup --release  # run them, in that order
```

`Usage: sovrium automations held <automation> [config] [--release | --discard] [--run <id>] [--json]`

## What each flag does

- Without a flag, `held` lists the runs the automation's flood protection held, oldest first.
- `--release` runs them in that order, as the automation's `runAs` account or the system, never as you.
- `--discard` cancels them as `Discarded by an operator` and clears their trigger data.
- `--run <id>` takes one held run only.
- `--json` prints `{ automation, action, runs }`, each run with its `id` and `heldAt`.

## Constraints

- With nothing held, it prints `No held runs of <automation>.` and exits `0`.
- Each release or discard writes one audit entry.

## Prove it live

After `--release`, `sovrium automations held new-signup` prints `No held runs of new-signup.`, and the run history shows the released runs.
