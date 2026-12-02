# Testing an Automation From the Shell

> Run an automation, or one of its steps alone, on data you pin in a file or on what an earlier run carried, without firing its trigger and without a server.

`sovrium automations test` runs an automation by hand on the host, next to the database. It reads the config and database as `sovrium seed` does.

```text
Usage: sovrium automations test <automation> [config] [--step <name>] (--from-run <id> | --input <file>) [--as <email>] [--json]
       sovrium automations held <automation> [config] [--release | --discard] [--run <id>] [--json]
```

```console
$ sovrium automations test invoice-customer --step recordInvoice --input pinned.json
  recordInvoice  completed
Test run 4f1c…: completed
```

## Choosing the data

Give exactly one of:

- `--input <file>`: a JSON file `{ "trigger": { … }, "steps": { "<step>": { … } } }`. `trigger` is what the steps read as `{{trigger.data.…}}`. `steps` pins the outputs of earlier steps, for `--step`.
- `--from-run <id>`: an ended run of the same automation. Its trigger data and step outputs are reused.

## What it runs

Without `--step`, the whole automation runs with its side effects: records are written, email is sent. With `--step <name>`, that one top-level step runs alone, against the trigger data and earlier outputs.

The test records its own run with the trigger name `test`. It prints one line per step, then `Test run <id>: <status>`. `--json` prints `{ runId, automation, step, status, output, error }`. It exits 0 when the run completed, completed with errors, or paused, and 1 when it failed.

## Testing as a person

```bash
sovrium automations test close-deal --input deal.json --as ana@example.com
```

`--as <email>` runs the test as if that account started it by hand. Record steps follow her permissions, and she is recorded as the starter. A step she may not do fails with `Resource not found` and writes nothing.

A manual trigger's `requiredRole` and `permissions.trigger` refuse her as they would on its routes. Without `--as`, the test acts as the trigger would: the system or the automation's `runAs`.

:::details When `automations test` refuses

Each refusal exits 1 and records nothing.

- **An automation the config does not declare.** The declared ones are listed.
- **A step the automation does not have.** Its steps are listed.
- **A step inside a loop or a path.** Test the step that contains it, which the message names.
- **Both data flags, or neither.** Give exactly one.
- **A run id that names no ended run of this automation.**
- **A run that kept no data**: a trigger with `history: minimal` or `none`, or a confidential automation. Use `--input` instead.
- **A step reading an earlier output the run never recorded**, because the automation changed since. The step is named; pin it with `--input`.
- **`--as` with an address no active account holds**: `No active account holds '<address>'.`

:::

## Releasing held runs

```bash
sovrium automations held new-signup --release
```

`held` lists the runs the automation's flood protection held, oldest first. `--release` runs them in that order, as the automation's `runAs` account or the system, never as you. `--discard` cancels them as `Discarded by an operator` and clears their trigger data. `--run <id>` takes one held run only.

With nothing held, it prints `No held runs of <automation>.` and exits 0. `--json` prints `{ automation, action, runs }`, each run with its `id` and `heldAt`. Each release or discard writes one audit entry.
