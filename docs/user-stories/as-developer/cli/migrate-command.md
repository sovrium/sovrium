# Migrate Command

> **Feature Area**: CLI - Standalone Migrate Path
> **Schema**: `src/infrastructure/database/drizzle/migrate.ts`
> **E2E Specs**: `specs/cli/migrate-command.spec.ts`

---

## Overview

`sovrium migrate` brings a database's schema forward without booting the app. On a platform whose only entry point is `sovrium start`, migrating and booting are the **same action**, and that coupling is fine until a boot cannot complete: a separate command gives the operator a route to the database in that case, and lets a platform run migrations in its release phase.

It also says what it did. "Did nothing" and "migrated 7 → 14" are different answers, and an operator must be able to tell them apart without connecting to the database by hand.

The command has three modes:

| Mode                       | Question it answers               | Exit                  |
| -------------------------- | --------------------------------- | --------------------- |
| `sovrium migrate [config]` | Bring this database forward.      | 0 applied / 1 refused |
| `… --dry-run`              | What _would_ change?              | 0 (unless refused)    |
| `… --check`                | Is this database safe to upgrade? | 0 safe / 1 unsafe     |

### Two migration machines, one word

"Migration" names two independent systems, and the command owns both. A Layer-A-only command would bring the auth and system tables forward and leave the operator's own tables behind, so `migrate` followed by `start` would still do schema work inside the web process.

|               | **Layer A — baked migration set**                                    | **Layer B — dynamic tables**           |
| ------------- | -------------------------------------------------------------------- | -------------------------------------- |
| Source        | `drizzle/*/migration.sql`, `drizzle/sqlite/*/migration.sql`          | `app.tables[]` in the config           |
| Covers        | `auth.*`, `system.*`, the pgvector column                            | User tables, views, junctions, indexes |
| Applied by    | `runMigrations` (`migrate.ts`)                                       | `initializeSchema`                     |
| Decided by    | migration **name** (the folder name, vs `__drizzle_migrations.name`) | SHA-256 of the table snapshot          |
| Failure class | a rewritten released migration                                       | a type coercion over populated rows    |

**Layer A runs first, always.** A `type: 'user'` field emits a real
`FOREIGN KEY … REFERENCES auth.user(id)`, so the dynamic
DDL cannot precede the migration set on a database where `auth.user` does not yet exist.

---

## US-CLI-MIGRATE-COMMAND: Migrate a database without booting the application

**As a** self-hosted operator,
**I want to** bring my database's schema forward — and to ask what would change, and
whether it is safe to try — with commands that do not start the app,
**so that** I can recover a deploy whose boot cannot complete, decide whether an upgrade
needs a maintenance window, and let a platform run migrations as a release phase instead
of inside the web process.

### What the Command Is Not

It does not replace the ordering of the boot, which is a guarantee of its own (DEC-099, `US-MIGRATIONS-BOOT-MIGRATION-ORDERING`): `sovrium start` runs its migrations before anything that needs them. The command makes an upgrade that cannot boot _recoverable_, and lets the operator look before migrating.

### How It Should Work

- `sovrium migrate [config]` applies every pending Drizzle migration for the dialect
  resolved from `DATABASE_URL`, then brings `app.tables[]` forward, then exits. It starts
  no server and binds no port.
- **It must not construct the application runtime** — no auth instance, no Hono app, no
  route wiring. That property is the whole point: it has to succeed on exactly the
  databases where `sovrium start` cannot, and it inherits the boot's fragility the moment
  it shares the boot's wiring. `CLI-MIGRATE-003` pins it as a behaviour rather than a
  promise, by running the command with `DATABASE_URL` and nothing else — no `AUTH_SECRET`,
  no `BASE_URL`. A command that builds the auth instance cannot get through that.
  Covering Layer B means decoding the config, the one step that could drag the application layer back in: lazy dynamic imports, the pattern `seed.ts` uses, keep it out.
- It is idempotent: a run over an already-current database exits 0 and applies nothing, so
  a platform `postdeploy` hook can call it on every deploy.
- It reports what it applied, so "did nothing" and "migrated" read differently from outside.
- **`--dry-run` names what would change and writes nothing.** Layer A is read from the
  migration folders and named by folder name (`20260830063526_perpetual_karma`) — the same
  string drizzle records in `__drizzle_migrations.name`, so what the operator reads is what
  the database will record. Layer B is simulated by read-only introspection — `TransactionLike` is a
  one-method structural interface, so `getExistingColumns` runs outside a write transaction
  and every decision downstream of it is pure data. Any operation the command cannot
  faithfully simulate — the `recreateTableWithDataEffect` branch, whose statement list
  depends on runtime state — is **named and labelled unsimulated, never omitted**. A dry
  run that under-reports is worse than no dry run, because an operator uses it to decide
  whether to open a maintenance window.
- **`--check` answers whether the upgrade is safe to attempt, and writes nothing.** Exit 0
  safe, exit 1 unsafe. It reports the dialect, the resolved migrations folder, and
  applied-versus-pending counts, and refuses on the three conditions that would abort an
  upgrade mid-flight: duplicate account identities, duplicate OAuth `client_id`s, and a
  released migration whose stored hash no longer matches the shipped file. It is a pre-flight, not a guarantee.
- **The plan names the object that will really change.** A table carrying a `lookup`,
  `rollup` or `count` field is stored as `<name>_base` behind a `<name>` VIEW. The
  `--dry-run` report describes THAT topology: statements that alter columns are planned
  against `<name>_base` (`would alter table correspondances_base (N statement(s))`), a
  change that only affects computed fields is reported as `would rebuild view
correspondances`, and a computed field is never planned as a physical column. An edit
  to an unrelated table plans nothing against `<name>_base` at all.
- **The plan names the topology change.** Adding a table's FIRST `lookup`, `rollup` or
  `count` field, or removing its last one, changes which relation holds its rows, and
  the migration does it by RENAME — rows, `id` sequence and incoming foreign keys move
  with the table, nothing is copied and nothing is created empty. The `--dry-run` report
  says so in those words: `would rename table correspondances to correspondances_base
(rows kept)` with its `ALTER TABLE … RENAME TO …` line, then `would rebuild view
correspondances`; and in the other direction `would rename table correspondances_base
to correspondances (rows kept)`, after the `DROP VIEW` that frees the name. It never
  reports `would create table <name>_base` over a table whose rows are about to move
  into it, and it never plans a column change against the VIEW. A plan that describes a
  different migration from the one that runs is the under-reporting DEC-107 classes as a
  defect: the operator reads "a new, empty table" and prices a data migration that is
  not going to happen — or misses the one that is.
- **Dropping a populated table needs one-shot consent.** When the config no longer
  declares a table that still holds rows, `--dry-run` prints the real statement
  (`would drop table archived_campaigns (3 rows)` with its `DROP TABLE` line) and exits 1,
  `--check` exits 1 naming the table and its rows, and the apply path refuses before
  writing anything. **Boot always refuses** — it has no flag, and a removed table has no
  config entry left to carry `allowDestructive`. The consent is
  `sovrium migrate --allow-destructive`, run once by the operator after reading the plan;
  it applies the drops the plan names and nothing else. An EMPTY removed table still drops
  without consent. The engine's own `<name>_base` and junction tables are never "removed
  tables" (see
  [View-Backed Table Data Preservation](../migrations/schema-evolution.md#us-migrations-schema-evolution-view-backed-data-view-backed-table-data-preservation)).
- A failure reports **the driver's own message**. A `DrizzleQueryError`'s own text is `Failed query: …`, with the real cause two `.cause` hops away, so the command prints the cause.
- A config path is accepted (and auto-discovered when omitted, matching `start`) because
  the dialect and connection come from the environment while the config remains the app's
  identity; the command must refuse rather than guess if neither is resolvable.

### Out of Scope

- Down-migrations / rollback. Released migrations are frozen and roll forward only — see
  `docs/infrastructure/database/drizzle.md` §"Migration Immutability".
- Wiring a platform's `postdeploy` hook. That belongs to the operator's deployment; the command only makes such a hook possible.
- Auto-repairing what `--check` finds. Deleting one of two colliding authentication rows
  silently severs a person's login or drops a live password; naming the rows and refusing
  is the value, and the operator decides which row survives.

### Acceptance Criteria

| Spec ID         | Criterion                                                                                                                                                                                                                                                                                                                                                                                                 | Status |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-MIGRATE-001 | Applies every pending migration to a database left at the previous release baseline, exits 0, and reports what ran                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-MIGRATE-002 | Idempotent: a second run over an already-current database exits 0 and applies nothing                                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-MIGRATE-003 | Migrates with `DATABASE_URL` alone, because it constructs no application runtime                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-MIGRATE-004 | Also brings `app.tables[]` forward: user tables from the config exist after the run                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-MIGRATE-005 | Applies the migration set before the dynamic tables, so a `type: 'user'` field's FK into `auth.user` resolves                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-MIGRATE-006 | `--dry-run` names each pending migration by folder name and leaves the applied count unchanged                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-MIGRATE-007 | `--dry-run` reports the dynamic-table DDL it would run and creates no table                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-MIGRATE-008 | `--dry-run` over an already-current database reports nothing pending and exits 0                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-MIGRATE-009 | `--dry-run` labels any operation it cannot faithfully simulate rather than omitting it                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-MIGRATE-010 | `--check` reports dialect, resolved migrations folder, and applied-vs-pending counts, and writes nothing                                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-MIGRATE-011 | `--check` exits 1 naming the offending rows when duplicate account identities would block the upgrade                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-MIGRATE-012 | `--check` exits 1 naming the offending rows when duplicate OAuth `client_id`s would block the upgrade                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-MIGRATE-013 | `--check` exits 1 when a released migration's stored hash no longer matches the shipped file                                                                                                                                                                                                                                                                                                              | ✅     |
| CLI-MIGRATE-014 | `--check` exits 0 on a healthy database at the current schema                                                                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-MIGRATE-015 | A failure reports the driver's own message, not drizzle's `Failed query: …` wrapper                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-MIGRATE-016 | Refuses when no config path is given and none can be discovered                                                                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-MIGRATE-017 | Refuses with the driver's message when the database is unreachable                                                                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-MIGRATE-018 | `--dry-run` of a second lookup plans a view rebuild and nothing against the base table, never an `ALTER TABLE` against the VIEW nor a physical column for a computed field                                                                                                                                                                                                                                | ✅     |
| CLI-MIGRATE-019 | `--dry-run` over a config that removes a populated table prints the real `DROP TABLE` and exits 1 with the refusal naming the table and its row count                                                                                                                                                                                                                                                     | ✅     |
| CLI-MIGRATE-020 | The apply path refuses to drop a populated table unless run with `--allow-destructive`, which applies only that drop                                                                                                                                                                                                                                                                                      | ✅     |
| CLI-MIGRATE-021 | `--check` exits 1 naming the table when the plan would drop a populated table                                                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-MIGRATE-022 | `--dry-run` of an edit to an unrelated plain table plans nothing against a lookup-backed table                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-MIGRATE-023 | `--dry-run` of the first lookup on a populated plain table plans a rename to the base table (rows kept) and a view rebuild, never a new base table                                                                                                                                                                                                                                                        | ✅     |
| CLI-MIGRATE-024 | `--dry-run` of removing the last lookup plans dropping the view then renaming the base table back, and nothing against the view                                                                                                                                                                                                                                                                           | ✅     |
| CLI-MIGRATE-025 | The rename the plan names for a table becoming or ceasing to be view-backed is what the migration runs, and every row is kept                                                                                                                                                                                                                                                                             | ✅     |
| CLI-MIGRATE-026 | `--dry-run` of an unchanged config names the view rebuild an engine upgrade performs when the installed view is not the one this version writes                                                                                                                                                                                                                                                           | ✅     |
| CLI-MIGRATE-027 | `--dry-run` names the unique constraint or index it would create for an added field and for a field turned unique, on both engines, writes nothing, and names neither once applied                                                                                                                                                                                                                        | ✅     |
| CLI-MIGRATE-028 | `--dry-run` and the apply both exit 1 when a field turning unique holds duplicate values, naming the table, the field and a duplicated value, and the apply changes nothing                                                                                                                                                                                                                               | ✅     |
| CLI-MIGRATE-029 | `--dry-run` of a field drop that rebuilds a SQLite table lists each hand-made index or trigger it will not recreate because it names the removed column                                                                                                                                                                                                                                                   | ✅     |
| CLI-MIGRATE-030 | The `Migrations:` line names what outlives the run: the checkout's folder from source, `embedded in this binary` from the compiled binary, never the temporary folder the binary unpacks its migrations into; the `Dialect:` line is unchanged                                                                                                                                                            | ✅     |
| CLI-MIGRATE-031 | `--dry-run` and the apply both exit 1 when a required field with no default is added to a table that holds rows, naming the table, the field and the row count, and the apply changes nothing                                                                                                                                                                                                             | ✅     |
| CLI-MIGRATE-032 | `--check` lists a pending change to a config table (a field whose type changed, an added or dropped column) with the statements `--dry-run` would run, never says the database is at the current schema while one is pending, exits 0 when the change is safe to apply, and writes nothing                                                                                                                | ✅     |
| CLI-MIGRATE-033 | `sovrium migrate --help` says that `--check` covers the config tables, and that it exits 0 when the pending changes are safe to apply and 1 when one would block the upgrade                                                                                                                                                                                                                              | ✅     |
| CLI-MIGRATE-034 | `--allow-destructive` dropping a table that holds rows keeps the activity entries of its records without the values they held, and the entries of every other table keep theirs                                                                                                                                                                                                                           | ✅     |
| CLI-MIGRATE-035 | `--allow-destructive` dropping a table that holds rows sets the retention of its signing requests that had none, a record capture or a request still open, so the next retention pass removes them, and leaves the retention of a request that already ended as its flow set it                                                                                                                           | ✅     |
| CLI-MIGRATE-036 | `--allow-destructive` dropping a table that holds rows deletes the shares, grants, comments and notifications of its records, and leaves those of every other table whole                                                                                                                                                                                                                                 | ✅     |
| CLI-MIGRATE-037 | `--allow-destructive` dropping a table whose records hold files removes those files from a local folder and from the file catalog, and keeps every file a table the config still declares holds, matched by its exact name                                                                                                                                                                                | ✅     |
| CLI-MIGRATE-038 | When one file of the dropped table cannot be removed, `--allow-destructive` still completes the drop, removes the other files, names the file it left behind, and keeps it owed so a later retry removes it                                                                                                                                                                                               | ✅     |
| CLI-MIGRATE-041 | `--allow-destructive` dropping a table whose files the database itself holds removes their bytes and catalog entries, and keeps every file a table the config still declares holds                                                                                                                                                                                                                        | ✅     |
| CLI-MIGRATE-042 | `--allow-destructive` dropping a table whose files an S3-compatible store holds removes those objects and their catalog entries, and keeps every file a table the config still declares holds                                                                                                                                                                                                             | ✅     |
| CLI-MIGRATE-048 | `--allow-destructive` dropping a table whose comments carry files removes those comments, their files and the files' bytes, on SQLite and PostgreSQL, and leaves the comments and files of every declared table whole                                                                                                                                                                                     | ✅     |
| CLI-MIGRATE-039 | `--allow-destructive` dropping a table clears the arguments and answers of the MCP tool calls about its records, keeping their tool, caller and time, and leaves the calls about other tables whole                                                                                                                                                                                                       | ✅     |
| CLI-MIGRATE-040 | Upgrading to the release whose MCP tool-call trail lists the records of each call clears the arguments and answers of every call logged before it, keeping their tool, caller and time                                                                                                                                                                                                                    | ✅     |
| CLI-MIGRATE-043 | On PostgreSQL, a field changed from integer to number while a formula reads it is applied: `--check` exits 0, and `migrate` then gives the column its new type, keeps every value and recomputes the formula                                                                                                                                                                                              | ✅     |
| CLI-MIGRATE-044 | On PostgreSQL, every statement `--dry-run` prints for a field type change that a formula reads is one the database accepts as it stands                                                                                                                                                                                                                                                                   | ✅     |
| CLI-MIGRATE-045 | On PostgreSQL, `--check` and `--dry-run` of a table rebuild that changes a field to a type one of its values cannot hold exit 1 naming the table, the field and the value, never say the plan is safe, and `migrate` refuses it with every value kept                                                                                                                                                     | ✅     |
| CLI-MIGRATE-046 | On PostgreSQL, a short-text field changed to integer while every value it holds is a whole number is applied: `--check` exits 0, and `migrate` then converts every value                                                                                                                                                                                                                                  | ✅     |
| CLI-MIGRATE-047 | On PostgreSQL, `--check`, `--dry-run` and `migrate` all refuse an in-place field type change that one of its values cannot survive, naming the table and the field (the plan names the value too), and nothing changes                                                                                                                                                                                    | ✅     |
| CLI-MIGRATE-050 | `--check` and `--dry-run` given a value, `--check=true` or `--dry-run=false`, answer as the bare flag does, and nothing is migrated: neither an engine migration nor a config table                                                                                                                                                                                                                       | ✅     |
| CLI-MIGRATE-051 | Beside a changed formula, `--dry-run` names a renamed field, old name and new, exits 0, and `migrate` carries its values; `--dry-run`, `--check` and `migrate` all exit 1 for a removed field that holds values, naming the table, the field and `allowDestructive`, and nothing changes, on SQLite and PostgreSQL; on SQLite all three also refuse a renamed field whose new type cannot hold its values | ✅     |

**The mode** each criterion exercises is readable from the criterion itself: `--dry-run` and `--check` name their flag, and the rest are the plain apply path.

**The `Migrations:` line (`CLI-MIGRATE-030`).** The compiled binary carries its migrations inside the executable and unpacks them into a temporary folder for the length of one run, removed when the run ends, so naming that folder would name a path that no longer exists. From the binary the line reads `Migrations: embedded in this binary`; from source it names the checkout's folder, which outlives the run (DEC-888).

**A plan is what PostgreSQL will run (`CLI-MIGRATE-043` to `-047`).** `--check` and `--dry-run` describe what `migrate` runs. A change PostgreSQL can apply is planned so it applies (`-043`, `-044`): PostgreSQL refuses a bare `ALTER COLUMN … TYPE` on a column a generated column reads, so the formula is part of the plan. A change one stored value cannot survive is refused by the plan, naming the table, the field and the value (`-045` for a rebuild, `-047` for an in-place change, where the apply names the field too), and is never called safe. A parsing conversion every value survives, such as short text to integer, is applied (`-046`). Which conversions are safe is ruled in DEC-1815. A type change no formula reads is planned as `CLI-MIGRATE-032` says.

**Integer width.** The engine does not widen integer columns: an app declares a domain over `bigint` for a field instead (`APP-TABLES-FIELD-TYPES-INTEGER-036`, DEC-1842). The id `CLI-MIGRATE-049` is not used.

### Implementation References

- **Command**: `src/cli/commands/migrate.ts` and `src/cli/commands/migrate-report.ts`; it reaches the database through lazy dynamic imports, so no application runtime is loaded
- **Layer A**: `src/infrastructure/database/drizzle/migrate.ts` (`runMigrations`, `resolveMigrationsFolder`)
- **Layer B**: `src/infrastructure/database/schema/schema-initializer.ts` (`initializeSchema`)
- **Read-only simulation of Layer B**: `TransactionLike` (`src/infrastructure/database/sql/sql-execution.ts`) is a one-method structural interface, so `getExistingColumns` runs outside a write transaction
- **The branch `CLI-MIGRATE-009` covers**: `recreateTableWithDataEffect`, reached when `needsTableRecreation` fires (`src/infrastructure/database/schema-migration/migration-statements.ts`)
- **Duplicate-identity probes**: `src/infrastructure/database/drizzle/account-issuer-preflight.ts` and `src/infrastructure/database/drizzle/migrate-preflight.ts`
- **Hash drift**: drizzle-orm's `readMigrationFiles` computes the `sha256` of each `migration.sql` and stores it in `__drizzle_migrations`, then decides what to apply by `name` and never reads the hash back, so the comparison is this command's own
- **Help text**: `MIGRATE_HELP_TEXT` in `src/cli/runtime/command-help.ts`; it opens with `Usage:` (`CLI-COMMANDS-HELP-006`)
- **Error legibility**: `withCauseInMessage` (`src/infrastructure/auth/better-auth/adapter-errors.ts`) gives the driver's own text behind a `DrizzleQueryError`
- **Dialect resolution, shared with boot**: `src/domain/models/process-env/database/database-dialect.ts` (`parseDatabaseDialectConfig`)
- **Frozen released baseline reused by the specs**: `src/infrastructure/database/drizzle/__fixtures__/v0.22.2/pg`, deliberately left in the flat layout of drizzle's earlier format so the specs exercise the one-time bookkeeping upgrade; never regenerate it and never convert it with `drizzle-kit up`
- **Decisions**: `docs/user-stories/decisions.md` — DEC-100, DEC-107, DEC-1688 (a table dropped with `--allow-destructive` takes the values of its activity entries with it)

### Related

- `US-MIGRATIONS-BOOT-MIGRATION-ORDERING` (DEC-099) — the ordering of migrations at boot; this command is the recovery path beside it.
- Manual: the command's article is `src/cli/commands/cli-migrate.docs.md` (with the cross-cutting `src/docs/operations/migrations.md`). `Docs CLI Command Drift` fails on a documented `sovrium <cmd>` that does not dispatch.

---

## Regression Tests

| Spec ID                  | Workflow                                                                                                                                                                                                                                                                                                                                            | Status |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `CLI-MIGRATE-REGRESSION` | Operator diagnoses a stranded database, dry-runs it, migrates, re-checks clean, and the app then boots and serves; then prices lookup-table and table-removal changes from the plan and only consents to the drop it was shown; then reads a table becoming view-backed, and back, off the dry-run plan, and the migration runs exactly that rename | `[x]`  |

---

## Coverage Summary

| User Story             | Title                                              | Spec Count            | Status   |
| ---------------------- | -------------------------------------------------- | --------------------- | -------- |
| US-CLI-MIGRATE-COMMAND | Migrate a database without booting the application | 50 + 1 regression     | Complete |
| **Total**              |                                                    | **50 + 1 regression** |          |
