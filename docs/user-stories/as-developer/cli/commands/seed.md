# `sovrium seed` — Load Seed Data Into an App's Tables

> **Feature Area**: CLI - Seeding
> **Command**: `sovrium seed [config] [--dir <path>] [--mode if-empty|upsert|replace] [--table <name>] [--dry-run] [--request <file>] [--report <file>]`
> **Source**: `src/cli/commands/seed.ts`
> **E2E Specs**: `specs/cli/commands/seed.spec.ts`
> **Canonical Story**: [Seeding Data](../seeding-data.md) (`US-CLI-SEEDING-DATA`)
> **Remote mode**: [Seed a hosted app](seed-remote.md) (`US-CLI-COMMANDS-SEED-REMOTE`)

---

## US-CLI-COMMANDS-SEED: `sovrium seed` Command Surface

**As a** platform operator running demo apps, or a developer who just ran `sovrium init --template crm`,
**I want to** run `sovrium seed` to load a template's sample data into its tables from plain files,
**so that** an app boots with something to look at instead of empty tables — without a browser, without a running server, and without Bun or Node on the machine.

### Why this is a command and not a config property

Seed data is content, not configuration. Three consequences shaped the design:

- A template's `app.yaml` is read by people. Inlining rows would bury the configuration under sample data.
- A config property implies a running app reads it. Nothing would — seeding is an operation, not a runtime behavior.
- A demo app is often re-seeded on a schedule, **on a host with no Bun and no Node**. Only the binary is present, so only a CLI verb can do it.

### Behavior

#### Arguments

| Argument    | Default         | Meaning                                                                           |
| ----------- | --------------- | --------------------------------------------------------------------------------- |
| `config`    | discovered      | Path to the app config (`.json`, `.yaml`, `.yml`, `.ts`)                          |
| `--dir`     | `<config>/seed` | Directory of `<table>.yaml` seed files. An explicit path resolves against the CWD |
| `--mode`    | `if-empty`      | `if-empty` \| `upsert` \| `replace`                                               |
| `--table`   | every file      | Restrict to one table. **Repeatable**                                             |
| `--dry-run` | off             | Report the plan, write nothing                                                    |

When no `config` argument is given, the file is auto-discovered in the current working
directory — the first existing file among `app.yaml` → `app.yml` → `app.ts`,
the same candidate list and order `sovrium start` and `sovrium validate` use (`app.json`
is deliberately excluded — it is the Heroku/Scalingo/Render deploy-manifest filename; see
[`start`](start.md)). A `.json` config must be named explicitly. `./app.yaml` is the fallback when nothing is discovered, and the refusal reads: `Error: File not found: ./app.yaml`.

The default `--dir` is anchored on the **config file's directory**, not the process CWD: a `seed/` folder belongs to the app it seeds, so `sovrium seed /srv/demos/crm/app.yaml` finds `/srv/demos/crm/seed` from any working directory. This matches `resolveDefaultPublicDir`, which anchors the default `public/` the same way and for the same stated reason — a default that moves with the caller's `cd` lets one binary serve two different file sets from two shells.

A CWD-anchored default is unusable for anyone passing an absolute config path — a `systemd` unit whose working directory is `/`, a developer seeding a template from a repo root, or the E2E suite, all of which would look for `seed/` beside the process instead of beside the app.

**An extracted bundle seeds from its own `seed/`.** A host unpacks a `sovrium bundle` archive into one directory and runs `sovrium seed <root>/project/app.json`. The bundle puts its seed files at `<root>/seed/`, beside `project/` rather than inside it, so with no `--dir` the command recognises that layout — the config at `project/app.json` with the bundle's `manifest.json` one level up — and reads `<root>/seed/`, the same way `sovrium start` finds the bundle's `public/`. An explicit `--dir` wins. An explicit `--dir` resolves against the CWD, as any path argument should. Either way the refusal reports the **resolved** path, never the token the operator typed (`CLI-COMMANDS-SEED-003`): `./seed not found` is unactionable when the working directory belongs to a service unit.

#### Remote mode

With `--app <slug>`, or `--remote` in a project whose `.sovrium/cloud.json` links it to an app on the signed-in cloud, the command seeds that **hosted** app instead; without either it always seeds this machine, link or not. A remote run opens no local database: the cloud's machine loads the `seed/` folder of the deployment the app runs, with this same seeder, as the app. `--mode`, `--table`, `--today` and `--dry-run` keep their meaning and are computed on the host; `--yes` confirms outside a terminal, and `replace` also takes `--confirm <slug>` after the host has taken a backup of the app. That contract is `US-CLI-COMMANDS-SEED-REMOTE`.

To support it, the command also takes `--request <file>` (the options as JSON, `{ mode, tables?, today?, dryRun? }`, in place of the flags) and `--report <file>` (the run's report written as JSON, `seedReportSchema`, also on a refusal as `{ error }`) — the two files a hosting machine's one-shot seed unit passes it. A dry run under `if-empty` also counts each targeted table's rows, and reports a table that holds some as `[dry-run] <table>: would skip (<n> rows already present)` — the preview a developer of a hosted app reads before seeding it.

#### Exit codes

- **`0`** — every targeted table was seeded, skipped by `if-empty`, or reported by `--dry-run`
- **`1`** — any refusal (see `US-CLI-SEEDING-DATA` for the catalogue) or any write failure

There is no partial-success exit code. A run that wrote three tables and failed on the fourth exits `1`, because a scheduled reset reads a green exit as a healthy one.

**A table is written whole or not at all** (CLI-COMMANDS-SEED-019). In the default `if-empty` mode each table's records are written as one unit, in the file's order. A record the database refuses (a duplicate of a `unique` value, say) rolls its whole table back, so the table is left empty rather than holding the records that came before the refused one, and the error still reads `<table>.yaml (key "<key>"): <reason>`. The unit is the table, not the run: the tables written before the failing one keep their records, which is what the run above that "wrote three tables and failed on the fourth" means. Fixing the file and running `sovrium seed` again then seeds the emptied table, since `if-empty` skips only the tables that hold rows. A whole-run unit was not chosen: on PostgreSQL, or on a SQLite file a server also reads, it would hold the one write slot for the whole load.

#### Migration

`sovrium seed` runs the **same two steps `sovrium start` runs**, in the same order, before writing anything:

1. `runMigrations(parseDatabaseDialectConfig())` — the system tables
2. `initializeSchema(app)` — the app's own tables, from the config

This is what makes the command correct against a **fresh database** and against a **stopped app** — both required, because a scheduled reset runs it on an empty copy of the database, before the app is started.

It deliberately does **not** run boot's best-effort post-schema steps (attachment-URL backfill, connection seeding, agent-user sync, RAG embedding). Those are startup concerns; running them from a verb named `seed` would give the command side effects its name does not promise.

### Example Invocations

```bash
# Seed a freshly scaffolded project (default mode: only empty tables)
$ sovrium seed
Seeded 4 tables: companies (12), contacts (48), deals (23), tasks (31)

# Nightly demo reset — deterministic full refresh against a stopped app
$ sovrium seed /srv/demos/crm/app.yaml --mode replace

# Idempotent replay: safe to run twice, matched by each file's mergeOn
$ sovrium seed --mode upsert

# Inspect the plan without writing
$ sovrium seed --dry-run
[dry-run] companies: would create 12 records
[dry-run] contacts:  would create 48 records
[dry-run] no changes written

# One table (repeatable)
$ sovrium seed --table deals --table tasks

# A table that already has rows is skipped, not overwritten
$ sovrium seed
Skipped companies (12 rows already present)
```

### Acceptance Criteria

| Spec ID                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Criterion                                                                                                                                                                                                                                                        | Status |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-SEED-001                                                                                                                                                                                                                                                                                                                                                                                                                                        | `sovrium seed <config>` seeds an empty table and exits 0                                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-SEED-002                                                                                                                                                                                                                                                                                                                                                                                                                                        | A missing config file exits 1 naming the path                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-SEED-003                                                                                                                                                                                                                                                                                                                                                                                                                                        | A missing seed directory exits 1 naming the resolved path                                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-SEED-004                                                                                                                                                                                                                                                                                                                                                                                                                                        | `--mode` with an unrecognised value exits 1 and lists the accepted modes                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-SEED-005                                                                                                                                                                                                                                                                                                                                                                                                                                        | `--table` is repeatable and restricts the run to exactly those tables                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-SEED-006                                                                                                                                                                                                                                                                                                                                                                                                                                        | `--table` naming a table with no seed file exits 1 and lists what exists                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-SEED-007                                                                                                                                                                                                                                                                                                                                                                                                                                        | `--dry-run` reports the plan and writes no rows                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-SEED-008                                                                                                                                                                                                                                                                                                                                                                                                                                        | `seed` appears in `sovrium --help` with its flags                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-SEED-009                                                                                                                                                                                                                                                                                                                                                                                                                                        | The flags parse as flags, not as the positional config path                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-SEED-010                                                                                                                                                                                                                                                                                                                                                                                                                                        | Seeding migrates a fresh database first, with no server running                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-SEED-011                                                                                                                                                                                                                                                                                                                                                                                                                                        | `sovrium seed` with no `--config` discovers a non-YAML candidate (`app.ts`) instead of assuming `./app.yaml`                                                                                                                                                     | ✅     |
| CLI-COMMANDS-SEED-012                                                                                                                                                                                                                                                                                                                                                                                                                                        | Seeding the config of an extracted bundle with no `--dir` reads the bundle's `<root>/seed/`; an explicit `--dir` still wins                                                                                                                                      | ✅     |
| CLI-COMMANDS-SEED-013                                                                                                                                                                                                                                                                                                                                                                                                                                        | `--report <file>` writes the per-table report as JSON, with the lines the command prints                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-SEED-014                                                                                                                                                                                                                                                                                                                                                                                                                                        | `--request <file>` takes the mode, the tables and the dry run from the file instead of the flags                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-SEED-015                                                                                                                                                                                                                                                                                                                                                                                                                                        | A refused run still writes `--report <file>`, holding the refusal as `error`                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-SEED-016                                                                                                                                                                                                                                                                                                                                                                                                                                        | An `upsert` record that leaves empty the table's only unique field is refused by `--dry-run` and by the real run alike, before any write, naming the file, the record key, the field and the `mergeOn` fix, in the output and in `--report`                      | ✅     |
| CLI-COMMANDS-SEED-017                                                                                                                                                                                                                                                                                                                                                                                                                                        | Seeding a row whose `signature` field already holds a signature with a different value refuses that row naming the field, keeps the stored signature, and exits non-zero                                                                                         | ✅     |
| CLI-COMMANDS-SEED-018                                                                                                                                                                                                                                                                                                                                                                                                                                        | A `rich-text` value seeded from a file is stored cleaned, as the records API stores it, while a plain text value is stored as typed; `sovrium import --apply`, which writes through the seed, stores it the same way                                             | ✅     |
| CLI-COMMANDS-SEED-019                                                                                                                                                                                                                                                                                                                                                                                                                                        | In the default mode, each table's records are written together or not at all: when one record of a table is refused, none of that table's records remain, the tables written before it keep theirs, and the error still names the seed file and the record's key | ✅     |
| CLI-COMMANDS-SEED-020                                                                                                                                                                                                                                                                                                                                                                                                                                        | `--dry-run` given a value, `--dry-run=true` or `--dry-run=false`, still reports the plan and writes no rows                                                                                                                                                      | ✅     |
| CLI-COMMANDS-SEED-REGRESSION                                                                                                                                                                                                                                                                                                                                                                                                                                 | Full `sovrium seed` command-surface workflow                                                                                                                                                                                                                     | ✅     |
| `CLI-COMMANDS-SEED-009` is not a formality. `parseArgs` derives the positional config from `nonFlagArgs[1]`, and any value-carrying flag absent from `FLAG_VALUE_OPTIONS` leaves its value in the positional stream — so `sovrium seed --mode upsert app.yaml` would silently treat the string `upsert` as the config path and report "file not found: upsert". The same omission from `KNOWN_VALUE_FLAGS` makes `findUnknownFlag` reject the flag outright. |

### Implementation References

- Command handler: `src/cli/commands/seed.ts`
- Dispatch wiring: `src/cli/index.ts` (`persistentCommands.seed`, `HELP_TEXT`) + `src/cli/runtime/dispatch.ts` (`KNOWN_VALUE_FLAGS`, `KNOWN_BOOLEAN_FLAGS`, `FLAG_VALUE_OPTIONS`, and a repeatable-flag reader)
- Seed file format: `src/domain/models/seed/`
- Migration steps reused: `src/infrastructure/database/drizzle/migrate.ts` (`runMigrations`), `src/infrastructure/database/schema/schema-initializer.ts` (`initializeSchema`)
- E2E spec: `specs/cli/commands/seed.spec.ts`
