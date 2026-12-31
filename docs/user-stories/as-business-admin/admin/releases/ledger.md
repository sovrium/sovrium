# Boot Ledger API

> **Feature Area**: Admin - Boot ledger (`GET /api/admin/releases`, `GET /api/admin/releases/:hash`)
> **Schema**: `src/infrastructure/database/drizzle/schema/boot-ledger.ts` and its mirror `src/infrastructure/database/drizzle/schema-sqlite/boot-ledger.ts` (the store), `src/domain/models/api/admin/releases/ledger.ts` (the wire contract)
> **E2E Specs**: `specs/admin/releases/ledger.spec.ts`
> **Status**: `[x]` Complete
> **Depends on**: ADR-022 **A6**, surface 8

---

## Overview

An operator inheriting a Sovrium instance can read what it runs — `GET /api/admin/config/schema` reflects the live `App`. The boot ledger says **when it started running that**, and what the engine did to the database on the way in.

Three facts about a boot live apart. `configHash` is computed in `src/infrastructure/server/lock-file.ts` and written to the lock file, which holds exactly one value and is overwritten on the next start. `__drizzle_migrations` records which engine migrations were applied and when, but nothing joins that to the configuration that was booting at the time. The app-table DDL the engine derives from `tables` is applied inside a transaction in `schema-initializer.ts` and not kept by it.

The boot ledger assembles them: **one row per server start whose `app.version` or config hash differs from the previous row**, carrying the two versions, the two hashes, the boot time, the engine migrations applied since the previous row, the app-table DDL the engine derived, and a **redacted** snapshot of the configuration that booted. Two adjacent rows give a diff, and the diff is the thing an operator actually wants: _what changed between the deploy that worked and the one that did not._

**It records; it never stages.** Every row describes a boot that already happened. There is no verb that creates, edits or deletes one over HTTP — the row is written by the boot path, as an effect of a start the instance had already committed to. That is the distinction A6 draws between this and the `no version ledger/history` clause of D1, whose referent is ADR-021's _draft_ store: a ledger of boots holds no candidate.

**Nothing reverts.** A6 refuses a revert affordance by name. Restoring a previous configuration changes what the instance runs, which is A1's test failed outright, and the way to do it is `git revert` and redeploy — D2's channel, which the ledger exists to record rather than replace.

---

## US-ADMIN-RELEASES-LEDGER: Read what this instance has booted, and what changed between two boots

**As a** Sovrium operator holding an instance that behaved differently after a deploy,
**I want to** read every boot that changed the app's version or its configuration, see the engine migrations and table DDL each one applied, and diff any boot against the one before it,
**so that** I can answer "what changed, and when did it start running?" without a shell, a git checkout, or the person who deployed it.

### The surface is a system table, not a config key

Unlike `app.decisions[]`, nothing here is authored. The operator declares no ledger and cannot configure one; it is a `system.*` table the engine writes to, in the same family as `system.automation_runs` and `system.audit_log` — append-only, system-written, read-only over HTTP. A6 names this parallel explicitly and it is the one that governs: _"nobody has ever read `automation_runs` as an automation editor."_

### The table

`system.boot_ledger` on PostgreSQL; `system_boot_ledger` on SQLite, through `systemTable()` in `schema-sqlite/table-helpers.ts`. The two definitions are column-for-column mirrors.

| Column                | Type (pg / sqlite)                               | Meaning                                                                                              |
| --------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `id`                  | `text` PK / `text` PK                            | Row identity. The exact, permanent address of one boot.                                              |
| `app_name`            | `text NOT NULL DEFAULT 'default'`                | Which app's ledger, mirroring `design_system_shares.app_name`.                                       |
| `app_version`         | `text` (nullable)                                | `app.version` as booted. Null when the config declares none — most do not.                           |
| `engine_version`      | `text NOT NULL`                                  | `getSovriumVersion()` at the moment of capture.                                                      |
| `prev_engine_version` | `text` (nullable)                                | The previous row's. Null on the baseline row.                                                        |
| `config_hash`         | `text NOT NULL`                                  | 12 hex chars. See "The hash is of the redacted snapshot" below.                                      |
| `prev_config_hash`    | `text` (nullable)                                | The previous row's. Null on the baseline row.                                                        |
| `booted_at`           | `timestamptz NOT NULL DEFAULT now()` / `integer` | When the capture ran, which is within a second of the boot it records.                               |
| `booted_by`           | `text` (nullable)                                | `sovrium <verb>` when the process entered through the CLI, `embedded` for a library boot. See below. |
| `summary`             | `text NOT NULL`                                  | A generated one-line label, derived from the diff at capture. Never operator prose.                  |
| `stats`               | `jsonb NOT NULL` / `text` (JSON)                 | `{ added, removed, tables, fields, automations, agents, links }` — derived once at capture.          |
| `engine_migrations`   | `jsonb NOT NULL` / `text` (JSON)                 | `[{ folder, appliedAt, statements }]` applied **since the previous row**. See below.                 |
| `derived_ddl`         | `jsonb NOT NULL` / `text` (JSON)                 | `[{ statement, table, appliedAt }]` — the app-table DDL derived from the two snapshots' `tables`.    |
| `snapshot`            | `jsonb NOT NULL` / `text` (JSON)                 | The **redacted** `App` this boot ran. The only thing a diff is ever computed from.                   |

Indexes: `boot_ledger_app_booted_at_idx` on `(app_name, booted_at)`, which is the only access path either read uses. **No unique index on `config_hash`** — an operator who reverts a change and redeploys boots a hash the ledger has seen before, and that is a real boot that must get a real row. The consequence for addressing is handled below.

### The hash is of the **redacted snapshot**

`computeConfigHash` is fed the canonical JSON of the redacted snapshot rather than the config file's bytes. Three things follow, and each is a property rather than an accident:

- **"The hash changed" and "the snapshot differs" become the same statement.** The lock file's hash is over file _content_, so reformatting `app.ts`, re-ordering two keys, or editing a comment changes it. Fed into a ledger, that writes a row whose diff is empty — a change that never happened, recorded forever.
- **A rotated secret writes no row.** A hardcoded credential is `***` on both sides, so the snapshot is unchanged and no row appears. The ledger must not be a secret-change oracle, and this is what stops it being one.
- **It costs the ledger's hash agreeing with the lock file's.** They are different numbers over different inputs and the console must never present them as the same value. The ledger's is the one the operator sees at `/_admin/changelog`; the lock file's is internal to `sovrium start`/`reload`.

The snapshot is serialised with **stable key order** before hashing. An unstable serialisation makes every restart look like a change, which is the failure mode that turns the whole surface into noise.

### `engine_migrations` means "since the previous ledger row", not "at this boot"

The natural reading — _what this boot applied_ — has a hole in it, and the hole is reachable. A boot that upgrades the engine without touching the config changes neither `app.version` nor the config hash, so under A6's rule it writes **no row** — while applying real migrations. Read literally, those migrations would be lost from the ledger entirely.

Defining the column as _applied since the previous row_ closes it. On an ordinary boot the two readings coincide. In the gap, the next row that _is_ written carries the migrations applied while nothing was being recorded, and the ledger stays complete. For the **baseline** row, which has no predecessor, it is every migration `__drizzle_migrations` currently holds — the honest statement that this is the engine state the ledger starts from.

`statements` is the number of statements in the shipped `migration.sql` for that folder, counted by splitting on `--> statement-breakpoint` and discarding empties. `shippedMigrations()` in `migration-folder.ts` reads each file.

### `derived_ddl` is derived from the two snapshots, not observed from the transaction

A6's own words are _"the app-table DDL the engine **derived** from `tables`"_, and derived is what this is. `initializeSchema` returns `void` and applies its statements inside a `TransactionLike` several layers down; collecting them would mean threading a mutable sink through the whole schema-migration layer for the benefit of an observability row.

Computing them instead from `(previous row's snapshot.tables, this boot's tables)` through the same generators the initializer uses is pure, testable without a database, and — this is the part that matters — cannot disagree with reality in the direction that would hurt. If `tables` is unchanged the derivation is empty and the initializer also skipped (the checksum matches); if `tables` changed the checksum differs and the initializer ran a full migration. The two agree wherever an operator could tell.

`appliedAt` on each entry is the row's `booted_at`. There is no per-statement timestamp to be had, and inventing one would be the more precise-looking lie.

### `booted_by` says how the process started, and does not invent a person

`sovrium start` when `process.argv[2]` names a CLI verb, `embedded` otherwise. **The engine does not know who deployed it**: it has no credential for the operator at boot, and the honest half is the command. The console renders `booted_by` alone.

### The addressing problem, and how `:hash` resolves

`GET /api/admin/releases/:hash` takes either a 12-hex **config hash** or a row **id**, and the list returns both for every row.

The hash is the address the console links and the one an operator reads off a diff, so it has to work. But A→B→A is a legitimate sequence of three boots in which two rows carry the same hash, so a hash is not an identity. The rule is therefore: **a hash resolves to the newest row carrying it**, and every row is additionally addressable by its `id`, exactly. That is git's `ref`-or-`sha` shape and it fails in the direction an operator can recover from — the newest is the one they almost always mean, and the id is there when it is not.

An unknown value — neither a hash nor an id in this ledger — is **404**, not 400. It is indistinguishable to a caller from a hash that belongs to another instance, and a 400 would tell an anonymous prober that the shape was right.

### The baseline row has no diff, and that is the A6 bound made observable

_"Both sides of any diff are boots that happened."_ The first row has no predecessor, so its detail read returns `diff: []` and `previousConfigHash: null`. It does **not** return the whole snapshot rendered as `+` lines — that would be a diff against an empty configuration that never booted anywhere, which is the exact shape A6 refuses. The console renders "first recorded boot" and, if the operator wants the configuration, the head view serves it.

The detail read also **does not carry the snapshot**. It is stored to be diffed against, not to be served: `GET /api/admin/config/schema` is where A1 put the reflection, and a second serialisation of the whole config on a second route is a second place to leak.

### Redaction happens at **capture**, and covers the whole row

A1's condition, restated by A6 with the boundary moved earlier: a config-reflection surface that leaks a secret is not a defective implementation of an authorised surface, it is an unauthorised surface. Because the ledger **persists**, redaction on read is not enough — a row redacted on the way out is a plaintext credential at rest, reachable by every backup, every restore, every ad-hoc query, and the MCP internal-table reader.

So: the capture builds the **entire row payload** — snapshot, derived DDL, summary, stats — and passes it through `redactSecretsForApp` in **one** call, before the insert, and before the hash. Not the snapshot alone: A6 says in terms that the cover is _everything persisted in the row_, and names the derived DDL as the reason, since DDL derived from config can carry a config value into a `DEFAULT` clause.

`redactSecretsForApp` is the one redactor and **does not grow a sibling**. A second serializer is a second place to leak and the first one's contract is not guarding it. Note what that inherits, from `src/domain/models/api/admin/config/schema.ts`: `redactSecretsForEnv` alone is a **no-op** on an `App`, because `$env.X` references are resolved at use time and never at boot, so the object holds the token and not the secret; only `collectConnectionSecrets`, composed into `redactSecretsForApp`, catches a hardcoded literal. A redaction test written against a config that uses `$env.` everywhere proves nothing and passes vacuously — which is why `-006` plants a literal and a positive control beside it.

`$env.X` tokens survive redaction by design: a variable name is not a credential, and it is precisely the observability A1 authorises.

### MCP registration and the reserved-name denylist

The table is registered in `SYSTEM_INTERNAL_TABLES` (`src/domain/models/app/tables/internal-tables.ts`). That is not optional: the companion test iterates the Drizzle system exports and fails on a table that is not in the registry, and A6 makes registration a condition of the authorisation.

`snapshot` is **denylisted**. Not because it is unsafe — it is redacted at capture, which is the whole point — but on the `file_storage_bytea` precedent: an entire configuration document inside an MCP tool response is unbounded and not useful to an AI client. `derived_ddl`, `engine_migrations` and `stats` stay visible: they are small, redacted, and answering "what did this instance do to its own schema?" is exactly what the read-only MCP surface is for.

An operator table colliding with the name is refused: `isReservedInternalPrefix` rejects any user-defined table whose name starts with `system_`, which covers the SQLite physical name, and PostgreSQL puts the table in its own schema.

### Retention

A6 leaves retention to the schema owners by name, _"pruning being a delete, which is data CRUD"_. The ledger keeps **the 200 most recent rows per `app_name`**, pruned at the insert, with no age bound.

- A row is written only on a change, so 200 rows is many years for a real app and a couple of months for one under active development.
- An **age** bound would empty the ledger of a dormant instance, and a dormant instance is precisely the one whose operator has forgotten what it runs.
- A row is roughly the size of the configuration, which is the argument for a bound at all.
- Pruning the oldest row leaves the next-oldest pointing at a `prev_config_hash` that no longer resolves. Its detail read answers `diff: []` with a `previousConfigHash` that is present but unresolvable, and says so — it does not fabricate a diff and does not 500.

### What writes no row

- **An engine-only upgrade.** A6 clause 8 says _app version or config hash_; the migrations such a boot applied are carried by the next row that is written (see `engine_migrations` above).
- **A `--watch` hot reload.** It changes the running configuration without a server start. The next start's diff spans everything that changed in between, because both sides are still boots that happened.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                        | Status |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-RELEASES-LEDGER-001 | A first boot writes exactly one baseline row: `current`, no previous hash, and the declared `version` echoed     | ✅     |
| ADMIN-RELEASES-LEDGER-002 | An unchanged restart writes nothing: the ledger still holds one row, with its original `bootedAt`                | ✅     |
| ADMIN-RELEASES-LEDGER-003 | A config-only change writes a second row whose `previousConfigHash` is the first row's `configHash`              | ✅     |
| ADMIN-RELEASES-LEDGER-004 | The baseline row names the engine migrations it started from; a same-binary config change names none             | ✅     |
| ADMIN-RELEASES-LEDGER-005 | A boot that adds a table records the derived `CREATE TABLE`; a boot that touches no table records no DDL         | ✅     |
| ADMIN-RELEASES-LEDGER-006 | A hardcoded connection secret is absent from the stored snapshot, the diff and the DDL, while its sibling is not | ✅     |
| ADMIN-RELEASES-LEDGER-007 | The list is newest-first, carries flat totals that agree with its own rows, and marks exactly one row `current`  | ✅     |
| ADMIN-RELEASES-LEDGER-008 | A detail read by config hash returns that boot; the baseline row's diff is empty and names no previous hash      | ✅     |
| ADMIN-RELEASES-LEDGER-009 | The same boot is addressable by its row `id`, and a repeated hash resolves to the newest row carrying it         | ✅     |
| ADMIN-RELEASES-LEDGER-010 | An unknown hash answers 404, never 400, never 500                                                                | ✅     |
| ADMIN-RELEASES-LEDGER-011 | An anonymous caller gets 404 on both reads, in a boot where an admin gets 200                                    | ✅     |
| ADMIN-RELEASES-LEDGER-012 | A member gets 404 on both reads, never 403                                                                       | ✅     |
| ADMIN-RELEASES-LEDGER-013 | Both reads set `Cache-Control: no-store`                                                                         | ✅     |
| ADMIN-RELEASES-LEDGER-014 | A localised app that renders on the way up writes one row per boot, and an identical restart writes none         | ✅     |
| ADMIN-RELEASES-LEDGER-015 | Every recorded boot holds the configuration as authored: `$t:` tokens unresolved, never a per-language rendering | ✅     |

#### Which assertions discriminate

`-002` is the one that stops the capture being written as an unconditional insert. A server under a process supervisor restarts on a schedule; a ledger that records every one of those is a log, not a ledger, and the diff view becomes a wall of empty changes. It is also the assertion that fails if the snapshot is serialised with unstable key order, because then no two boots ever hash alike.

`-006` is the sharpest test in the file and the only one that can tell **capture-time** redaction from read-time. It asserts against the database row directly, not the endpoint: an implementation that redacts on serialisation passes every HTTP assertion here and still leaves a plaintext credential in the operator's backups, which A6 says is an unauthorised surface rather than a bug. Its positive control is a non-secret sibling prop from the same connection, asserted **present** in the same stored row — without it, an empty or unwritten snapshot would pass the absence check vacuously.

`-008` is A6's sharpest bound made observable. Both sides of a diff must have booted, so the baseline row — which has no other side — returns an empty diff rather than the whole configuration rendered as additions.

`-011` boots **one** app and reads it as an admin first. A 404 from a guard and a 404 from a route nobody mounted are the same three digits; without the admin 200 beside them, the two refusals prove nothing. It also asserts the **segment-less** list path, which Hono's `/*` cannot match — a `requireAdminTier` mounted only on `/api/admin/releases/*` leaves the list open to anonymous callers, and this is the test that says so.

`-014` and `-015` are not a restatement of `-002`. `-002` says an unchanged RESTART writes nothing; `-014` says the step before it: **one boot is one row**. The two come apart on a configuration the engine has to RENDER on its way up. A page-scoped `search-input` makes `startServer` run `prebuildSearchIndex` → `generateStatic` before the listener binds, and that pass renders the pages once per supported language, with every `$t:` token substituted. A render pass is not a boot, and it must write no row.

`-015` states the half `-014` cannot. An implementation that recorded the render pass and dropped the real boot would satisfy `-014` — one boot, one row, one stable hash — while recording a configuration the operator never wrote. The row is the config as AUTHORED, because `$t:` resolution is per language and a ten-language app has ten renderings and one configuration. Its positive control is the row count itself, asserted non-zero before any absence is claimed.

Both hold because the render pass creates no server at all. `generateMultiLanguageFiles` asks `serverFactory.buildRenderApp` for a Hono app and a `dispose`, not for a `ServerInstance` — so there is no `createServer` on the render path, and therefore no boot to capture. `RenderAppConfig` is `ServerFactoryConfig` with every socket-shaped field removed, which is what makes the absence structural.

The database chain runs once per command: `startServer` runs `startDatabase` before `prepareSearchArtifacts`, and `build` before its own pass, and the capture with it (CLI-LOG-OUTPUT-021, CLI-BUILD-GENERATION-009, CLI-BUILD-GENERATION-011). `build` passes `ephemeral: true` to `startDatabase`, which keeps its single run from recording a boot, since a build emits a site and starts nothing. CLI-LOG-OUTPUT-023 and CLI-BUILD-GENERATION-012 count the sockets a start and a build open, and expect zero throwaways.

`-004` deliberately asserts `statements > 0` rather than a number. Pinning the count would pin the shipped migration set and rot on the next `db:generate`, and a spec that has to be edited every time the engine changes is a spec people learn to edit without reading.

### Implementation References

- **Store**: `src/infrastructure/database/drizzle/schema/boot-ledger.ts` (pg) and its mirror `src/infrastructure/database/drizzle/schema-sqlite/boot-ledger.ts` (sqlite, through `systemTable()`), both re-exported from the barrels `src/infrastructure/database/drizzle/schema.ts` and `src/infrastructure/database/drizzle/schema-sqlite.ts`
- **Migrations**: one folder in `drizzle/` and one in `drizzle/sqlite/`
- **MCP registry**: `SYSTEM_INTERNAL_TABLES` in `src/domain/models/app/tables/internal-tables.ts`, with `snapshot` denylisted. The companion test iterates the Drizzle system exports and fails on a table that is not registered
- **Capture**: `src/infrastructure/server/boot-ledger-capture.ts`, a step of `runDatabaseStartup` (`src/infrastructure/server/startup-database.ts`), after `reconcileUserForeignKeys` and before the best-effort seeders
- **Hash**: `computeConfigHash` from `src/infrastructure/server/lock-file.ts`, over the canonical JSON of the redacted snapshot
- **Redactor**: `redactSecretsForApp` from `src/application/use-cases/automations/redact-secrets.ts` — the SAME one `GET /api/admin/config/schema` uses, never a sibling
- **Engine version**: `getSovriumVersion()` from `src/infrastructure/process/version.ts`
- **Engine migrations**: `shippedMigrations()` / `resolveMigrationsFolder()` in `src/infrastructure/database/drizzle/migration-folder.ts`, joined against `__drizzle_migrations`
- **Wire contract**: `src/domain/models/api/admin/releases/ledger.ts`, beside `admin/decisions/catalog.ts`
- **Read**: a use case under `src/application/use-cases/admin/` carrying its own `Effect.withSpan`, projected by `src/application/use-cases/admin/release-read-operations.ts`, beside the decisions read
- **Guards**: `requireAdminTier` on the EXACT path `/api/admin/releases` AND on `/api/admin/releases/*`, in **both** branches of `admin-route-guards.ts`. Both entries are needed and neither substitutes for the other: Hono's `/*` requires at least one segment, so a wildcard-only guard leaves the segment-less list open, while a bare-path-only guard leaves the detail read open
- **Console**: `/_admin/changelog` draws them; this story stops at the two reads
- **E2E Spec**: `specs/admin/releases/ledger.spec.ts`

---

## Implementation Notes

**Capture point.** `src/infrastructure/server/startup-database.ts`, inside `runDatabaseStartup`, as a step immediately after `reconcileUserForeignKeys(app)` and before the best-effort seeders. It is the first point at which both halves of the row are true: `runMigrations` has finished, so `__drizzle_migrations` is complete for this boot and the ledger's own table exists; `initializeSchema` and both reconcilers have finished, so the app tables match the config the row is about to claim. It is **pre-bind**, which is what makes `-001` deterministic instead of racy.

It is **non-fatal** in the manner of its neighbours — a ledger failure logs a warning and the boot continues. An observability row is not worth an outage, and an instance that cannot write one is still an instance that runs. But unlike the seeders it keeps its ordering inside the fatal chain, so the shape is a `flatMap` whose body catches rather than a step appended after them.

The CLI's `applyDatabaseMigrations` (`src/cli/commands/app-prelude.ts`, behind `sovrium migrate` and `sovrium seed`) deliberately does **not** capture. Those are not server starts, and a `migrate` that wrote a boot row would make the ledger claim a boot that never served a request.

**Ordering inside the capture** is load-bearing and is the one sequence to get right: read the newest row for `app_name` → build the full row payload → **redact the whole payload in one `redactSecretsForApp` call** → hash the redacted snapshot → compare against the previous row's `config_hash` and `app_version` → insert, or do nothing.

**Nothing boot-varying may enter the snapshot.** A resolved absolute path, a port, a timestamp or a generated id inside the `App` would make every restart hash differently and write a row, defeating `-002`. Table ids are assigned by array position and are stable; anything that is not is excluded from the hashed projection.

**Nothing in the ledger is ever read by the boot path.** A6 states this as a bound: a row that a future boot consulted would be a config-mutation transport with a table for a front door. The capture reads the previous row to compute `prev_*` and the stats, and writes; no other boot-path code touches the table.
