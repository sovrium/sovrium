# ADR 062: One Formula Language in the Domain, Lowered per Dialect, Never Stored Where Another Tool Cannot Read It

**Status**: Accepted
**Date**: 2026-11-12
**Decision Makers**: Architecture Review
**Related**: DEC-1536 (the product shape) · DEC-1537 and [ADR-063](./063-sheet-island-and-operation-batches.md) (the sheet, the language's second consumer) · [ADR-034](./034-placement-architecture-one-derivable-home-per-file.md) (placement) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) (work off the event loop) · [ADR-053](./053-database-as-a-scoped-layer-carrying-its-dialect.md) (the database layer) · [ADR-061](./061-parity-wave-1-runtime-dependency-intake.md) D6 (its `@formulajs/formulajs` row is superseded here) · `src/infrastructure/database/formula/**` · `src/infrastructure/database/sql/sql-column-generators.ts`

---

## Context

DEC-1536 decides one formula language: a parser and a function catalogue in the domain, computed
by the database for a table's formula field and by the engine for a sheet's cells. It asks where
the module lives, how today's SQL translator relates to it, how the catalogue's functions reach
each database, what happens when another tool opens an app's SQLite file, how PostgreSQL functions
are named and upgraded, how the evaluator's ceilings are enforced, how three engines are kept equal,
whether `@formulajs/formulajs` may serve as a test oracle, and what the sheet's browser bundle pays.

What was verified, 2026-11-12 on Bun 1.4.4:

- **The translator.** `src/infrastructure/database/formula/` is 4,035 lines, 2,245 of them outside
  tests. It rewrites formula text into SQL token by token; there is no evaluator in TypeScript.
  `FORMULA_ENGINE_VERSION` (`formula-engine-version.ts`, today `2`) makes a boot recompute every
  trigger-computed formula once when the stored version is older.
- **SQLite formula columns are `VIRTUAL`, not `STORED`.** `generatedColumnStorage` in
  `sql-column-generators.ts` emits `VIRTUAL` on SQLite because SQLite refuses
  `ALTER TABLE … ADD COLUMN … STORED`. DEC-1536's measurement used a `STORED` column; the engine
  never emits one.
- **What an unregistered function does to a file** (probe: a table with a `STORED` and a `VIRTUAL`
  column calling a registered `sov_dbl`, a trigger and a view calling it; the file reopened by a
  second handle without the function, and by `/usr/bin/sqlite3`):

  | Operation on the reopened file                    | Result                                                     |
  | ------------------------------------------------- | ---------------------------------------------------------- |
  | `SELECT id, n, s` (the stored column named)       | works                                                      |
  | `SELECT *` and any read of the `VIRTUAL` column   | `unknown function: sov_dbl()` (the `sqlite3` CLI included) |
  | a read of the view                                | `no such function`                                         |
  | any `INSERT` or `UPDATE` of the table, any column | `unknown function`                                         |
  | a write to the table carrying the trigger         | `no such function`                                         |
  | `PRAGMA integrity_check`, `VACUUM`, `VACUUM INTO` | fail                                                       |

  `VACUUM INTO` is how `sovrium backup` copies a live SQLite database
  (`src/infrastructure/filesystem/backup-workspace-live.ts`, on its own read-only handle). The
  ADR request's premise, "stored columns read fine; a write to the table fails", understates it: a
  function referenced from the schema breaks backups, `SELECT *` in every outside tool (Drizzle
  Studio, the `sqlite3` shell), integrity checks and every write.

- **`directOnly` closes it mechanically.** bun:sqlite's `Database#function` accepts
  `{ deterministic, directOnly }` (`vendor/bun/src/js/bun/sqlite.ts:194`, flags `0x800` and
  `0x80000`). Registered with `directOnly: true`, SQLite refuses to create a persistent generated
  column or trigger that calls the function (`unsafe use of sov_dbl()`), while a top-level
  statement, a `TEMP TRIGGER` on a main table and a `TEMP VIEW` all call it. The probe file, written
  through a `TEMP TRIGGER`, then reopened without the function: `SELECT *`, `INSERT`,
  `VACUUM INTO` and `integrity_check` all succeed, and the column holds the engine's last value.
- **bun:sqlite handles.** Six constructor sites open the app database
  (`drizzle/db-bun.ts`, `drizzle/migrate.ts`, `sql/dialect-ddl.ts`, `sql/sqlite-reader.ts` twice,
  `sql/sqlite-vec-extension.ts`), plus read-only ones in the backup, the SQLite-to-PostgreSQL copy
  and `restored-uploads.ts`; 51 non-test files import `bun:sqlite`.
- **PostgreSQL functions today** are trigger functions per table and five guards in the `system`
  schema; none is a function a formula calls. The harness runs `postgres:16-alpine`, so
  `ALTER COLUMN … SET EXPRESSION` (PostgreSQL 17) is not available.
- **Placement.** `bun run scripts/drift/check-layout.ts --explain` accepts both
  `src/domain/kernel/formula/…` and `src/domain/models/app/tables/formula/…` as shapes, but kernel
  topics are frozen at ten (`.claude/rules/layout.md`), and step 4 of the decision tree sends a
  module that names a feature concept to the property that owns it. Only a SUBdirectory of a
  property may carry a non-property name.
- **`jstat`'s licence.** The registry's `license` field is empty for `jstat@1.9.6`; the tarball
  carries `LICENSE` with the MIT text ("Copyright (c) 2013 jStat") and the legacy
  `"licenses": [{ "type": "MIT" }]` array in `package.json`. `bessel@1.0.2` is Apache-2.0.
  `@formulajs/formulajs@4.6.1` is MIT, 2.42 MB unpacked, published 2026-07-28. `jstat` is a UMD
  build last published 2022-11-21.

## Decision

### D1 — Placement: `src/domain/models/app/tables/formula/`

The tokenizer, parser, syntax tree, reference resolver (field names and A1 references), the
function catalogue's semantic entries, the evaluator and the ceilings live in
`src/domain/models/app/tables/formula/`, a subdirectory of the `tables` property. The formula
field and the `sheet` field are both field types of `tables`; the `pages` side (the `sheet`
component) names a table and a field and never needs the language. Not a kernel topic: the list
stays at ten, and a formula is a feature concept, not a feature-free helper.

The root files that are already formula logic (`tables/formula-keywords.ts`,
`table-formula-validation.ts`, `formula-result-type-service.ts`, `formula-clock-notice-service.ts`,
`formula-grant-notice-service.ts`) fold into the directory in `FORMULA-1`, with their tests.

The directory is **plain TypeScript with no runtime `effect` import** (types only), because the
sheet island imports it and the browser carries no Effect runtime (the standing decision against
client-side Effect). It imports only `src/domain/kernel/**` and its own files.

### D2 — The catalogue entry is split between the domain and infrastructure

| Half           | Holds                                                                                                                                                                                                                                                 | Lives in                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Semantic entry | names, arity, argument and result types, blank and error propagation, the reference implementation (pure, synchronous), golden cases, the `family`, and per dialect a lowering KIND: `sql`, `installed` (PostgreSQL), `registered` (SQLite) or `none` | `domain/models/app/tables/formula/catalogue/` |
| Lowering text  | the SQL each `sql` or `installed` lowering emits, and the bodies of the installed PostgreSQL functions                                                                                                                                                | `infrastructure/database/formula/`            |

The split keeps SQL text out of the island bundle. The emitter table is a
`Record<CatalogueName, …>` over the catalogue's own name union, so a catalogue entry declaring a
`sql` lowering with no emitter is a type error, not a runtime surprise. A function whose lowering
kind is `none` on the app's dialect is refused by `sovrium validate` and at boot, naming the
function and the dialect (DEC-1536 point 2).

### D3 — SQLite: registered functions never appear in anything the file stores

Every catalogue function with a `registered` lowering is registered on every engine handle with
`{ deterministic: true, directOnly: true }`. `directOnly` makes SQLite itself refuse a persistent
generated column, trigger, view, index, `CHECK` or `DEFAULT` that calls it. Therefore:

1. A formula whose lowering uses only SQLite's built-in SQL keeps today's storage (generated column,
   persistent trigger or view). Nothing changes for it.
2. A formula that needs a registered function (directly, or through another formula it reads) is a
   **plain column maintained by a `TEMP TRIGGER`** that the engine creates on each of its writer
   handles when the handle opens and after each schema migration. The value is computed by
   SQLite, inside the statement that writes the row, so every write road through the engine
   computes it, which is what DEC-1536 point 2 asked of "the database".
3. A persistent view that reads such a column reads the plain value; it never calls the function.

**The failure mode when another tool opens the file, stated:** the file opens; every table reads,
`SELECT *` included; `VACUUM INTO`, `integrity_check`, Drizzle Studio and the `sqlite3` shell
work; a row that another tool writes keeps the formula value the engine last wrote (or `NULL` for
a new row) until the engine next writes that row or recomputes on a raised
`FORMULA_ENGINE_VERSION`. The engine never detects an outside write. A stale value is recoverable;
an unopenable backup is not.

**One door for handles.** All bun:sqlite handles on the app database are opened by one function in
`src/infrastructure/database/sql/` (`openEngineSqlite`), which registers the catalogue and, for a
writer, creates the temp triggers. Read-only handles that run no formula (the backup's
`VACUUM INTO`, the SQLite-to-PostgreSQL copy) may stay outside it, each listed with a reason in the
census of D9.

### D4 — PostgreSQL: one versioned schema of `IMMUTABLE` functions, installed at boot

- **Schema**: `sovrium_formula`, created by the engine. Functions are named
  `sovrium_formula.<name>_v<n>`. A released version's body never changes.
- **Markers**: `LANGUAGE sql` (PL/pgSQL only where SQL cannot express it; never C, never an
  extension), `IMMUTABLE PARALLEL SAFE`, `STRICT` only when the catalogue states "blank in, blank
  out", `SECURITY INVOKER`. Bodies schema-qualify every call (`pg_catalog.round(…)`) instead of
  `SET search_path`, which would disable SQL-function inlining.
- **Privileges**: `REVOKE ALL ON SCHEMA sovrium_formula FROM PUBLIC`; `USAGE` and `EXECUTE` to the
  connecting role only. If the role cannot create the schema, a boot refuses only when the app
  declares a formula that needs an installed function, naming the grant it lacks.
- **Installed at boot, not by a Drizzle migration.** A boot installs the versions this binary's
  catalogue lists (`CREATE OR REPLACE` with the identical body is idempotent) and records the
  catalogue's hash on the schema checksum row, beside `formula_engine_version`. Drizzle migrations
  are immutable once released ([ADR-030](./030-drizzle-v1-migration-folders.md)); a catalogue that
  changes every release does not belong in them.
- **Upgrade when an implementation changes**: a new `_v<n+1>` is installed beside the old one; the
  schema migration rewrites each dependent generated column (drop and re-add: PostgreSQL 16 has no
  `SET EXPRESSION`), `FORMULA_ENGINE_VERSION` is raised so trigger-computed values recompute once,
  and a version no column depends on any more (`pg_depend`) is dropped on a later boot.
- **Why this is safe for outside tools**: the functions live in the database as SQL, so `pg_dump`,
  `psql` and any client read and restore the app with no extension and no engine.

### D5 — Migrating today's translator without changing a released app's stored results

`FORMULA-1` moves today's functions onto the catalogue in five steps, each its own commit series:

1. **Capture.** A corpus of every formula the repository holds (specs, templates, `*.docs.md`
   fences, the translator's tests) with the DDL today's translator emits for it on each dialect,
   frozen as a baseline.
2. **Land the domain module** with no consumer: parser, catalogue, reference implementations,
   golden cases.
3. **Land the new emitter beside the old one.** The acceptance bar is **byte-identical DDL** on both
   dialects for every corpus formula the old translator accepted. That is stricter than equal
   values on purpose: identical DDL means no released app's schema migration sees a changed
   expression, so no column is rebuilt and no stored value moves on upgrade. A formula that cannot
   be emitted identically is listed individually, with its recompute (`FORMULA_ENGINE_VERSION`
   raised once) and a values-equal proof on both engines.
4. **Switch** DDL generation to the new emitter. New `registered` and `installed` functions reach
   only formulas the old translator refused, which no released app can hold.
5. **Delete** the old translator; the corpus baseline stays as the regression snapshot.

### D6 — Ceilings are a domain contract; time is enforced cooperatively and backed by a worker

`FORMULA_LIMITS` in the domain module holds DEC-1536 point 8's numbers (text 8 KiB, depth 64,
1,000,000 steps and 2 seconds per sheet recalculation, recursion 32, iterations 1,000, text result
32 KB, array result 100,000 cells, regular expression 256 characters and its structural check).
The parser enforces text, depth and pattern; the evaluator counts steps.

A synchronous evaluator cannot be interrupted, so time is enforced in two layers:

- **Cooperative**: every 4,096 steps the evaluator compares `performance.now()` with its deadline
  and throws a typed ceiling refusal. `performance.now()` is the monotonic clock; a wall-clock
  timer counts host sleep.
- **Backstop on the server**: a sheet recalculation runs in a Bun `Worker` with the lifetime of
  [ADR-050](./050-code-steps-run-off-the-event-loop.md) D4, and `terminate()` fires 500 ms after
  the deadline. A two-second computation on the request thread is the stall ADR-050 measured.

The **step** ceiling is deterministic and identical in the browser and on the server, so a batch
the server refuses for steps is refused the same way in the editor. The browser computes an
optimistic preview only up to 100,000 steps and otherwise waits for the server's values; it has
no time ceiling of its own. A table formula evaluated by a registered SQLite function has no
recursion or iteration, so its step count is bounded by its syntax tree; a breach fails the write
through `sanitizeError` like any refused write.

### D7 — Equal results across TypeScript, SQLite and PostgreSQL: a conformance corpus

Each catalogue entry carries golden cases (at least one blank, one error and one boundary case).
They run three ways: against the reference implementation (unit test); against SQLite in process,
both the built-in lowering and the registered function (unit test, bun:sqlite); against PostgreSQL
through the dialect harness (an E2E spec on the existing PostgreSQL fixture). A lowering that
disagrees with the reference is a defect of the lowering. The catalogue states, and the corpus
pins:

| Axis              | Rule the catalogue states                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rounding          | half away from zero; the reference never uses `Math.round` (half toward +∞); PostgreSQL lowerings cast to `numeric`, since `round(double precision)` ties to even on common platforms                                             |
| Number to text    | shortest round-trip form; corpus cases for exponents (`1e+21`, `1e-7`), `-0` and integers above 2^53                                                                                                                              |
| Text comparison   | code-point order: `COLLATE "C"` on PostgreSQL (its default collation is the cluster's locale), `BINARY` on SQLite, and a code-point compare in TypeScript (`<` on JS strings compares UTF-16 units, which disagrees above U+FFFF) |
| Time zones        | dates read and computed in UTC, as the date functions already do; nothing reads the session `TimeZone`                                                                                                                            |
| Blanks and errors | each entry states its propagation; SQL `NULL` is the blank, and an error value never crosses into SQL (a function that would yield one on a table answers blank and the field's notice says why)                                  |
| Integer division  | operands cast as `castFormulaDivisionOperands` does today                                                                                                                                                                         |

### D8 — `@formulajs/formulajs`: a development-only oracle, for `FORMULA-6`, never at run time

Accepted as a **devDependency**, exact pin `4.6.1`, imported only by the conformance tests of the
`FORMULA-6` families (financial, engineering, statistical distributions), where an independent
numerical implementation catches a wrong reference; not by `FORMULA-1`, whose functions are pinned
by the specs' own golden values. `jstat`'s MIT licence is confirmed from its `LICENSE` file and
legacy `licenses` field, so the condition of the request is met. It never enters the production
closure, so it adds no row to the licences payload. Where it disagrees with the documented
spreadsheet behaviour, the golden case wins and the disagreement is recorded beside the case.
This supersedes ADR-061 D6's "Accept" row for the package as a runtime dependency.

### D9 — The browser bundle

The sheet island imports the language from the same module. The core catalogue (the `FORMULA-1`
set) is in the island's closure; each `FORMULA-6` family is a dynamic `import()` chunk loaded when
a document first names one of its functions (the parser knows the names before evaluation). Budgets,
set at first measurement by the formula of `scripts/lib/drift/island-mount-ceilings.ts` and held
by `Island Payload Budget`: the sheet island's mount cost including the core language at most
300 KB minified, each family chunk at most 60 KB. A raise is a dated, reasoned edit, as for every
row there.

## Gates

| Gate                                                                                         | Enforces                                                                                                                                                                                    | Exists?                     | Built in                   |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------- |
| SQLite's own `directOnly` refusal                                                            | D3: no persistent schema object calls a registered function; a unit test asserts `unsafe use of …` for a generated column and a trigger                                                     | the mechanism exists in Bun | `FORMULA-1`                |
| `SQLite Handle Census` (drift check)                                                         | D3: every `bun:sqlite` constructor on the app database goes through `openEngineSqlite`, or is listed read-only with a reason                                                                | must be built               | `FORMULA-1`, first commit  |
| ESLint block on `tables/formula/**`                                                          | D1: imports only `domain/kernel/**` and siblings, no runtime `effect` import; `no-eval`, `no-new-func`, `no-implied-eval`. The `files:` glob lands with the files (`ESLint Files Liveness`) | must be built               | `FORMULA-1`                |
| `Formula Catalogue Coverage` (drift check)                                                   | D2, D7: every entry has its golden cases and a lowering kind per dialect; every emitter names a catalogue entry                                                                             | must be built               | `FORMULA-1`                |
| Formula conformance corpus                                                                   | D7: reference, SQLite (unit) and PostgreSQL (E2E) agree                                                                                                                                     | must be built               | `FORMULA-1`                |
| `Formula DDL Parity` (unit test + baseline)                                                  | D5: byte-identical DDL for every formula the old translator accepted                                                                                                                        | must be built               | `FORMULA-1`, step 1        |
| `PostgreSQL Function Immutability` (drift check, baseline of body hashes per versioned name) | D4: a released `_v<n>` body never changes                                                                                                                                                   | must be built               | `FORMULA-1`                |
| `Island Payload Budget` rows                                                                 | D9                                                                                                                                                                                          | exists                      | `SHEETGRID-1`, `FORMULA-6` |

## Intake

- **Runtime**: none.
- **`@formulajs/formulajs` 4.6.1** (devDependency, at `FORMULA-6`): `bun add --dev --exact
@formulajs/formulajs@4.6.1` in its own `build(deps):` commit by the toolchain owner; no licences
  payload change (development closure); `bun run scripts/quality/check-dependency-audit.ts`;
  Knip sees the test import; an ESLint `no-restricted-imports` entry confines it to the conformance
  tests. Not vendored: [ADR-031](./031-vendor-foundational-dependencies-as-squashed-subtrees.md)
  vendors foundational runtime dependencies only.

## Consequences

- A table formula that needs a registered function on SQLite costs one plain column and a temp
  trigger per writer handle, and is stale under outside writes (D3). On PostgreSQL it costs an
  installed function per version.
- No released app's schema moves when `FORMULA-1` ships (D5); the bar is stricter than "same
  values", and the slice is sized for it.
- `FORMULA_ENGINE_VERSION` becomes the recompute lever for both a changed lowering and a changed
  installed version.
- `sovrium backup` keeps working on every app, which a persistent reference would have broken.

## Alternatives refused

- **Register the function and reference it from generated columns, triggers or views** (the
  request's proposal read literally): breaks `VACUUM INTO` (every backup), `SELECT *` in outside
  tools and every outside write. Measured above.
- **Compute the value at read time in the engine's SELECT** (no column at all): correct, but every
  reader of the field (filters, sorts, rollups, persistent lookup views, chained formulas) would have
  to inline the expression, and the column could not be indexed. The temp trigger gives a real
  column at the price of staleness under outside writes.
- **Compute every formula in TypeScript at write** (DEC-1536 option 3): refused by the product
  owner; the temp trigger is that computation done by the database on every engine write road.
- **A kernel topic `formula`**: the kernel is frozen at ten, and the module names a feature.
- **Install PostgreSQL functions in a Drizzle migration**: migrations are immutable once released.
- **`CREATE OR REPLACE` a function in place on upgrade**: PostgreSQL keeps `STORED` generated values
  computed with the old body, silently stale.
- **Runtime `@formulajs/formulajs`**: its blanks and errors follow its own conventions, it has no
  lowering, and it would add `jstat` and `bessel` to the sheet bundle.

## What the first slice must do

- **Spec lane (`FORMULA-1`)**: the story's criteria name observable results only (a value on both
  engines, the validate refusal naming function and dialect, a backup that still restores after a
  formula needing a registered function was added). Add one criterion that a database file holding
  such a formula is read by an outside SQLite client (`SELECT *` succeeds), and that the manual's
  formula fragment states the stale-under-outside-writes rule in plain words.
- **Implementer (`FORMULA-1`)**: D5 step 1 first (the corpus and its frozen DDL), then the census
  and `openEngineSqlite` (D3) before any registered function exists, then D5 steps 2 to 5. The
  toolchain owner lands the ESLint block and the three drift checks in the same series.

## Review

**Review date**: 2027-05-12, or when `FORMULA-6` lands, whichever comes first.
