# Testing an Automation From the Shell

> Run an automation, or one of its steps alone, on data from a file or from an earlier run, without its trigger or a server.

Use when the person asks: "try the invoice automation without waiting for a real order", "run just the email step again", "why did last night's run fail? replay it", "test it as if Ana had clicked the button".

## Operation

Run it on the host; it reads the config and database as `sovrium seed` does:

```console
$ sovrium automations test invoice-customer --step recordInvoice --input pinned.json
  recordInvoice  completed
Test run 4f1c…: completed
```

`Usage: sovrium automations test <automation> [config] [--step <name>] (--from-run <id> | --input <file>) [--as <email>] [--organization <id>] [--json]`

## Choosing the data

Give exactly one of:

- `--input <file>`: a JSON file `{ "trigger": { … }, "steps": { "<step>": { … } } }`. `trigger` is what the steps read as `{{trigger.data.…}}`. `steps` pins the outputs of earlier steps, for `--step`. The test runs as the automation's first trigger.
- `--from-run <id>`: an ended run of the same automation. Its data and step outputs are reused.

```json
{ "trigger": { "email": "ana@example.com" }, "steps": { "lookupClient": { "id": 12 } } }
```

## What it runs

- Without `--step`, the whole automation runs with its side effects: records written, email sent. With `--step <name>`, that top-level step runs alone, on the trigger data and earlier outputs.
- The test records a run with the trigger `test` and prints one line per step, then `Test run <id>: <status>`. `--json` prints `{ runId, automation, step, status, output, error }`.
- Exit `1` when the run failed, `0` otherwise, skipped or paused included.
- A step bound to a connection reads it as a server would: an unset credential variable skips the run, naming it, before any request.
- `--as <email>` runs it as if that account started it by hand: record steps follow her permissions and she is recorded as the starter. A step she may not do fails with `Resource not found` and writes nothing. A manual trigger's `requiredRole` and `permissions.trigger` refuse her as on its routes. Without `--as`, the test acts as the trigger would: the system or the automation's `runAs`.
- `--organization <id>` runs an `--input` test in that customer organisation (`auth.organizations`): it reaches its records alone, and `{{trigger.organization}}` holds the id. The account of `--as` must belong to it. `sovrium organizations list` prints the ids.
- In an app declaring `auth.organizations`, an automation without `organizations: all` finds this browser session:
  - `--from-run`: the one that run had; with `--as`, the one she would have starting it.
  - `--organization`: that organisation's.
  - `--input` alone: the operator's when the first trigger is a schedule or a webhook checking a secret. With another first trigger, or with `--as` (staff too), it starts signed out.

## Constraints

Each refusal exits `1` and records nothing.

- An automation the config does not declare, or a step it does not have: the declared ones are listed.
- A step inside a loop or a path: test the step containing it, which is named.
- A run id naming no ended run of this automation, or one that kept no data (`history: minimal` or `none`, a confidential automation): use `--input`.
- A step reading an output the run never recorded: it is named; pin it with `--input`.
- `--input` without `--organization`, for an automation asking for an `organization:*` role or reaching customers' records, unless it declares `organizations: all`: add it.
- `--organization` with `--from-run`: remove it, the test works where that run did.
- `--as` with an account outside the organisation: `The account '<address>' does not belong to the organisation '<id>'.`
- `--as` with an address no active account holds: `No active account holds '<address>'.`

## Prove it live

`sovrium automations test close-deal --input deal.json --as ana@example.com` ends with `Test run <id>: completed`, and the run history lists it as `test`.
