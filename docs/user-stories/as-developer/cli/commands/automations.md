# `sovrium automations test` — Run an Automation or One Step From the Shell

> **Feature Area**: CLI - Operating an install
> **Command**: `sovrium automations test <automation> [config] [--step <name>] (--from-run <id> | --input <file>) [--as <email>] [--json]`
> **Source**: `src/cli/commands/automations.ts`
> **E2E Specs**: `specs/cli/commands/automations.spec.ts`
> **Companion Stories**: [reindex.md](./reindex.md) (`US-CLI-COMMANDS-REINDEX` — the same config discovery, database and migrations); [automation-definitions.md](../../automations/automation-definitions.md) (`US-AUTOMATIONS-AUTOMATION-DEFINITIONS-003` — a confidential run keeps no data to run from); [runs-api.md](../../automations/runs-api.md) (the run history the command reads and writes)

---

## US-CLI-COMMANDS-AUTOMATIONS: `sovrium automations test` Runs an Automation, or One of Its Steps, on Pinned or Earlier-Run Data

**As a** developer debugging a workflow on the machine that runs it,
**I want to** run an automation, or one step of it alone, on the data an earlier run carried or on data I pin in a file,
**so that** I can see what that step does with real input, after a fix, without firing the trigger again and without the operator console ever writing anything.

### Why a command

Zapier tests a step with a previous run as its sample, Make re-runs a scenario once on replayed data, and n8n pins data to a node and executes it alone. In each, the button sits in the editor. Sovrium's console only reads (ADR-022, DEC-1347), and there is no config mutation or run control over HTTP to hang such a button on. Whoever runs a command on the host already holds the config, the database and every secret a step reads, so the shell is where a run started by hand on chosen data belongs. It has no HTTP route.

### Behavior

#### Arguments and flags

| Argument / flag   | Meaning                                                                                                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<automation>`    | The automation's name, as in the config                                                                                                                                                            |
| `config`          | Path to the app config; discovered in the current directory when omitted, as `sovrium seed` and `sovrium reindex` discover it                                                                      |
| `--step <name>`   | Run this one step alone instead of the whole automation. It must be a top-level step: a step inside a loop or a branch needs the item or the branch around it                                      |
| `--from-run <id>` | Take the data from this earlier run of the same automation: its trigger data, and the outputs its earlier steps recorded                                                                           |
| `--input <file>`  | Take the data from a JSON file: `{ "trigger": <the trigger data>, "steps": { "<step>": <its output> } }`. `steps` pins the outputs of earlier steps and is read with `--step`                      |
| `--as <email>`    | Run the test as this account, as if she had started it by hand: her permissions judge every record step, and her account is recorded as the starter and as the author of what it writes (DEC-1402) |
| `--json`          | Print one JSON object, `{ runId, automation, step, status, output, error }`, instead of the human lines                                                                                            |

Exactly one of `--from-run` and `--input` is given. The database is the one the server would open (`DATABASE_URL`, otherwise the SQLite file in the data directory); the server need not run.

#### What it does

- **The whole automation**: its steps run in order on the trigger data given, as a run started by its trigger would, with the same side effects.
- **One step**: that step's props are rendered against the trigger data and the outputs of the steps before it (recorded in the run named by `--from-run`, or pinned in the input file), and the step runs once, with its side effects. The steps before it do not run again; the steps after it do not run.
- **As an account** (`--as`): the run is one that account started by hand. A record step is judged against her table grants, row rules and field write audiences before it writes, and refused with the records API's `Resource not found` when she may not; what it writes is attributed to her (`created_by`, `updated_by`). Without `--as`, the test acts as the run its trigger would start, the automation's `runAs` account included.
- **Connections**: a step bound to a connection reads it as a running server would. The command registers the config's connections in the database it prepares, as a start does, so a database no server has started on is no different: a connection whose credential variable is unset makes the run end `skipped`, naming the connection and the variable, before any request leaves, and a configured credential goes out on the request to the connection's `baseUrl`.
- **Either way** the command records a run of its own, whose trigger name is `test`, holding the steps it ran, so the run history shows a test as a test. It prints one line per step run with its status, then `Test run <id>: <status>`.

#### What it refuses

Each refusal exits `1`, runs nothing and records nothing:

- an automation the config does not declare, naming it and listing the declared ones; a step the automation does not have, listing its top-level steps; a step nested in a loop or a branch, naming the step around it;
- both of `--from-run` and `--input`, or neither; an input file that cannot be read or is not JSON, naming the file;
- a `--from-run` id that names no run, or a run of another automation (both answered alike, naming the id);
- a run that has not ended (running, queued, or waiting on an approval or a delay): re-running a step of a live run could act twice;
- a run whose history kept no data to run from (`history: minimal` or `none` on its trigger, or a confidential automation), naming why and pointing to `--input`; a run recorded while its automation was confidential stays refused after `confidential` is dropped from the config, since the run carries the mark (DEC-1364);
- `--as` naming an address no active account holds, absent or banned, with one message for both (`No active account holds '<address>'.`); and, on a manual trigger, an account its `requiredRole` or `permissions.trigger` refuses, naming the role, as the trigger's own routes refuse her;
- **stale data**: a step whose props read an earlier step the run did not record (one added or renamed since), naming the missing step. A step rendered against data the run never had would run on blanks.

#### Exit codes

| Code | Meaning                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------- |
| `0`  | The test run completed, completed with errors, was skipped, or paused on an approval or a delay |
| `1`  | A refusal above, or the test run failed, timed out or was cancelled                             |

### Example Invocations

```bash
# Run the whole automation on the data a webhook will send
sovrium automations test invoice-customer --input ./samples/acme-order.json

# After fixing the invoice step, run it alone on what yesterday's failed run carried
sovrium automations test invoice-customer --step recordInvoice --from-run 0c577150-a1dc-404d-afbe-a687cf0f0374

# See what Maya's run would be allowed to do
sovrium automations test invoice-customer --input ./samples/acme-order.json --as maya@studio.example

# Pin an earlier step's output and read the result as JSON
sovrium automations test invoice-customer --step recordInvoice --input ./samples/pinned.json --json
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                                                                                          | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-AUTOMATIONS-001 | Without a server, `automations test` runs the whole automation on the trigger data of an input file, with its side effects, records a run whose trigger name is `test`, prints each step and the run's status, and exits 0                                                                                                                         | ✅     |
| CLI-COMMANDS-AUTOMATIONS-002 | With `--step` and `--from-run`, the command runs that one step on the outputs the earlier run recorded, records a test run holding that step alone, and leaves the steps before and after it unrun                                                                                                                                                 | ✅     |
| CLI-COMMANDS-AUTOMATIONS-003 | With `--step` and `--input`, the step runs on the trigger data and the earlier steps' outputs pinned in the file                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-AUTOMATIONS-004 | An unknown automation or step, a step nested in a loop, both or neither data flags, and a run id that names no run or a run of another automation each exit 1, naming what was wrong, and run and record nothing                                                                                                                                   | ✅     |
| CLI-COMMANDS-AUTOMATIONS-005 | A run that has not ended, a run whose history kept no data (minimal or confidential), and a step reading an earlier step the run never recorded are each refused with exit 1 and the reason, and run nothing                                                                                                                                       | ✅     |
| CLI-COMMANDS-AUTOMATIONS-006 | `automations` appears in `sovrium --help`                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-AUTOMATIONS-007 | A run recorded while its automation was confidential is refused with `--from-run` naming confidential, after `confidential` was dropped from the config, and runs nothing                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-AUTOMATIONS-008 | With `--as` a member, a record step on a table she may create in writes a row attributed to her, while a step on a table only admins may create in fails `Resource not found` and writes nothing; without `--as` the same step writes                                                                                                              | ✅     |
| CLI-COMMANDS-AUTOMATIONS-009 | With `--as`, the test run records her account as its starter, and `--step` with `--from-run` runs that step as her, judged by her permissions                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-AUTOMATIONS-010 | `--as` an address no account holds, and `--as` a banned account, each exit 1 with the same message and run and record nothing                                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-AUTOMATIONS-011 | On a manual trigger whose `requiredRole` is admin, `--as` a member exits 1 naming the role and runs nothing, while `--as` an admin runs                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-AUTOMATIONS-012 | On a database no server has started on, a step bound to a `bearer` connection whose token variable is unset makes the test run end `skipped`, naming the connection and the variable, and sends no request; with the variable set, the request goes to the connection's `baseUrl` carrying `Authorization: Bearer <token>`                         | ✅     |
| CLI-COMMANDS-AUTOMATIONS-013 | With `--organization`, a test run works in that organisation, as the account of `--as`, who must belong to it, and a trigger asking for `organization:owner` admits its owner; without it, an automation asking for such a role or reaching a customer table exits 1 naming the option and runs nothing, and `--from-run` works where that run did | ✅     |

### Implementation References

- Config discovery, the database and migrations: `src/cli/commands/app-prelude.ts`, as `src/cli/commands/reindex.ts` uses them
- The run engine the command drives: `src/application/use-cases/automations/run-automation.ts`; a step run alone renders its props as `src/application/use-cases/automations/run/step-executor.ts` does, against a context rebuilt from the run's stored trigger data and step outputs (`src/domain/models/app/automations/template-context-service.ts`)
- Which runs keep no data to run from: `keepsMinimalHistory` (`src/domain/models/app/automations/trigger/trigger-history-service.ts`) and the automation's `confidential` key; which runs have ended: `hasRunEnded` in the same module
- Which earlier steps a step reads: `src/domain/models/app/automations/step-read-service.ts`
- Decision: DEC-1347 (the step re-run is the CLI's, the console only reads); DEC-1402 (`--as`); DEC-1916 (the command registers the config's connections, as a start does)
- How a connection-bound step builds its credential, and when it skips: `src/application/use-cases/automations/action-handlers/auth-headers.ts` (`resolveConnectionHeaders`, `connectionHeaderRefusal`); the registration a start runs: `src/infrastructure/connections/connection-definition-seeder.ts`
- Who a hand-started run writes as, and how its writes are judged: `src/application/use-cases/automations/action-handlers/record/caller-gate.ts` (`writerActorOf`, `callerMayWrite`); a manual trigger's starter rule: `src/domain/models/app/automations/manual-trigger-role-service.ts`
- E2E spec: `specs/cli/commands/automations.spec.ts`
