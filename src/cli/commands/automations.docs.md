# Testing an Automation From the Shell

> Run an automation, or one of its steps alone, on data you pin in a file or on what an earlier run carried, without firing its trigger and without a server.

Use when the person asks: "try the invoice automation without waiting for a real order", "run just the email step again", "why did last night's run fail? replay it", "test it as if Ana had clicked the button".

## Operation

The person's AI runs it on the host, next to the database; it reads the config and database as `sovrium seed` does:

```console
$ sovrium automations test invoice-customer --step recordInvoice --input pinned.json
  recordInvoice  completed
Test run 4f1c…: completed
```

`Usage: sovrium automations test <automation> [config] [--step <name>] (--from-run <id> | --input <file>) [--as <email>] [--json]`

## Choosing the data

Give exactly one of:

- `--input <file>`: a JSON file `{ "trigger": { … }, "steps": { "<step>": { … } } }`. `trigger` is what the steps read as `{{trigger.data.…}}`. `steps` pins the outputs of earlier steps, for `--step`.
- `--from-run <id>`: an ended run of the same automation. Its trigger data and step outputs are reused.

```json
{ "trigger": { "email": "ana@example.com" }, "steps": { "lookupClient": { "id": 12 } } }
```

## What it runs

- Without `--step`, the whole automation runs with its side effects: records are written, email is sent. With `--step <name>`, that one top-level step runs alone, against the trigger data and earlier outputs.
- The test records its own run with the trigger name `test`, prints one line per step, then `Test run <id>: <status>`. `--json` prints `{ runId, automation, step, status, output, error }`.
- Exit `0` when the run completed, completed with errors, was skipped, or paused; `1` when it failed.
- A step bound to a connection reads it as a running server would: the config's connections are registered first, so a credential variable that is not set skips the run, naming the variable, before any request is sent.
- `--as <email>` runs it as if that account started it by hand: record steps follow her permissions and she is recorded as the starter. A step she may not do fails with `Resource not found` and writes nothing. A manual trigger's `requiredRole` and `permissions.trigger` refuse her as on its routes. Without `--as`, the test acts as the trigger would: the system or the automation's `runAs`.

## Constraints

Each refusal exits `1` and records nothing.

- An automation the config does not declare: the declared ones are listed.
- A step the automation does not have: its steps are listed.
- A step inside a loop or a path: test the step that contains it, which the message names.
- Both data flags, or neither: give exactly one.
- A run id that names no ended run of this automation.
- A run that kept no data (a trigger with `history: minimal` or `none`, or a confidential automation): use `--input` instead.
- A step reading an earlier output the run never recorded, because the automation changed since: the step is named; pin it with `--input`.
- `--as` with an address no active account holds: `No active account holds '<address>'.`

## Prove it live

`sovrium automations test close-deal --input deal.json --as ana@example.com` ends with `Test run <id>: completed`, and the run history lists that run under the trigger name `test`.
