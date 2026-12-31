# Trigger-Computed Formula Fields (cross-dialect)

> **Feature Area**: Tables - Field Types - Advanced - Formula - Trigger-Computed (cross-dialect)
> **Schema**: `src/domain/models/app/tables/`
> **E2E Spec**: `specs/tables/field-types/advanced/formula/trigger-computed-cross-dialect.spec.ts`

---

## US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-TRIGGER-COMPUTED-CROSS-DIALECT: Trigger-Computed Formula Fields

**As a** developer declaring a formula field that a generated column cannot express,
**I want to** have the value filled on write on **whichever engine** the app runs on,
**so that** a config that computes correctly on Postgres does not store NULL
forever on the SQLite default.

### Which formulas take the trigger path, and why

Most formula fields compile to a `GENERATED ALWAYS AS (…)` column that the
engine maintains itself. Two classes cannot, on either engine:

1. **Volatile** — a formula reading `CURRENT_DATE`, `NOW()`, `created_at` or
   `updated_at`. A generated column must be deterministic, so the value has to
   be written by a trigger.
2. **Chained** — a formula referencing another formula field. Neither engine
   permits a generated column to read another generated column, so both ends of
   the chain move to the trigger path.

`generateFormulaColumn` detects both and deliberately emits a **plain** column, which a trigger
fills. Both criteria are pinned on both engines, and the chained one is the **arithmetic** case,
which carries no date semantics at all.

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                                                                                                                                                         | Status |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-TYPES-FORMULA-190                  | A record created through the records API leaves a volatile (`CURRENT_DATE`) formula column holding a calendar day, not NULL, on both engines                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-191                  | A formula reading another formula computes both links of the chain on insert, on both engines, with no date function involved                                                                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-192                  | A formula reading a date as text (`CAST(due AS TEXT)`) boots on both engines, computes the same day label, and follows the date when it changes                                                                                                                                                                   | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-193                  | A formula reading a datetime as text boots on both engines and computes the same day                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-2 | A developer prints dates as labels and the app boots on either engine                                                                                                                                                                                                                                             | [ ]    |
| APP-TABLES-FIELD-TYPES-FORMULA-194                  | A trigger-computed formula added to a table that already holds rows is computed for every existing row, and the formulas it reads keep their values, on both engines                                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-195                  | Editing a trigger-computed formula recomputes every existing row, on both engines                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-196                  | Editing a generated formula into one that reads another formula recomputes every existing row and keeps the other formulas' values, on both engines                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-197                  | The create and update responses carry the values the triggers computed, and are the record a read returns right after, on both engines                                                                                                                                                                            | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-3 | A developer evolves the formulas of a table that already holds rows, release after release                                                                                                                                                                                                                        | [ ]    |
| APP-TABLES-FIELD-TYPES-FORMULA-198                  | A database stamped by an older formula engine has every formula column recomputed once at the next boot (no automation runs and no `updated_at` moves), and a later boot with the stamp current recomputes nothing, on both engines                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-TRIGGER-REGRESSION-4 | An operator upgrades a deployment whose previous binary left formula values unset, and the next boot fills them                                                                                                                                                                                                   | [ ]    |
| APP-TABLES-FIELD-TYPES-FORMULA-200                  | A CURRENT_DATE formula reads the UTC day on both engines, whatever time zone the database sessions run in                                                                                                                                                                                                         | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-201                  | A formula reading the created-at or updated-at stamp as text boots on both engines and reads the stamp's UTC hour                                                                                                                                                                                                 | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-202                  | A formula reading another formula whose result is a datetime reads its UTC day and hour on both engines, across midnight UTC                                                                                                                                                                                      | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-268                  | A table with a field named `text` computes a formula casting to `TEXT` on create and on update, on both engines, and a formula reading the `text` field still reads its value                                                                                                                                     | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-269                  | A table with fields named `integer` and `numeric` computes formulas casting to `INTEGER` and `NUMERIC`, on both engines, and a formula reading those fields still reads their values                                                                                                                              | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-270                  | A formula printing the first known of two dates and a `created-at` stamp (`SUBSTR(CAST(COALESCE(last_heard_on, known_since, added_on) AS TEXT), 1, 10)`) boots on both engines, stores the same ten characters `YYYY-MM-DD` whichever of the three it reads, and follows an update that changes which one is read | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-271                  | A formula printing a date that `IF`, `LEAST`, `NULLIF`, `COALESCE` or `add_days` chose or moved, through `CAST(… AS TEXT)` or joined to text, boots on both engines and reads the same day, on create and on update                                                                                               | ✅     |
| APP-TABLES-FIELD-TYPES-FORMULA-272                  | A formula falling back from a `date` to a `created-at` stamp, or comparing a `date` with one, boots on both engines and reads the stamp's UTC day                                                                                                                                                                 | ✅     |

### Rows that were there before the formula (`-194` … `-197`)

A trigger fills a trigger-computed column when a row is **written**. The migration that adds
(`-194`) or edits (`-195`, `-196`) such a formula therefore computes it for every existing row, and
the formulas that move to the trigger path with it keep their values. The create and update
responses are the row after its triggers (`-197`). All of it holds on both engines.

### A database an older formula engine wrote (`-198`)

`-194` … `-197` recompute the rows when the **config** changes a formula. A start whose config did
not change skips the migration, so the engine also keeps track of which version of itself computed
the stored values.

The engine stores a **formula-engine version** beside the schema checksum —
`formula_engine_version`, an integer on the checksum table's singleton row
(`system.schema_checksum` on PostgreSQL, `system_schema_checksum` on SQLite).
A boot that finds it older than the binary's, or absent (the state the column's
migration leaves on an existing database), recomputes every formula column once,
bounded like the `-194` backfill, fires no automation and leaves `updated_at`
alone; it then writes the binary's version. A binary raises its version whenever
it changes how formulas are computed, so an upgrade recomputes what an older
engine stored.

### Every date a trigger reads, in UTC (`-200` … `-202`)

A trigger-computed formula runs in the time zone of the database session on PostgreSQL, unless the trigger's function pins its own. SQLite has no session time zone: its clock and its date functions read UTC. Every trigger-computed formula that reads a date is computed with the session pinned to UTC and ISO dates, so both engines read the same day and the same hour:

- **A date, datetime or time field read as text**, or a datetime converted (`-192`, `-193`).
- **The clock** (`-200`): a formula reading `CURRENT_DATE`, `NOW()` or another clock function.
- **The row stamps** (`-201`): a formula reading a `created-at` or `updated-at` field as text.
- **A formula whose result is a date or a datetime** (`-202`), read by another formula: a slot starting at 23:30 UTC on 31 March reads `2026-03-31`.

### A field named after a SQL type (`-268`, `-269`)

A field may be named `text`, `integer`, `numeric` or after any other SQL type name: the name is valid and stays valid. The type after `AS` in a `CAST` is a type, never a field, while the same name elsewhere in the formula (`UPPER(text)`) still reads the field.

### A date that reaches the text through a function (`-270` … `-272`)

A date becomes text, or meets a stamp, by a conversion that follows the settings of the PostgreSQL session, so PostgreSQL refuses it in a generated column and the formula must take the trigger path. It does so when a `CAST` or a `||` stands on a field name, and also when a function stands in between. Three groups:

- **The first known of several dates** (`-270`), the last of them a row stamp: the day of a last contact. The stored value is the text of the day, ten characters, equal on both engines, and the stamp is read at its UTC day.
- **A date chosen or moved, then printed** (`-271`): `IF` or `CASE`, `LEAST` or `GREATEST`, `NULLIF`, `COALESCE`, `add_days`, or a pair of parentheses.
- **A date beside a stamp, with no text** (`-272`): `COALESCE(confirmed_on, booked_at)` or `starts_on > booked_at`.

Other formulas keep their generated column. `COALESCE` of two dates, a comparison of two dates, a number or a `YEAR` read as text, and every formula over `time` fields alone are among them.

### Implementation References

- **DDL generation**: `generateFormulaColumn` (plain column for volatile / chained formulas)
- **Trigger creation**: `createVolatileFormulaTriggers`, reached through `advancedTriggerEffects`
- **DDL-time guard**: `findUnsupportedFunctions`
- **Formula-engine stamp** (`-198`): the checksum store in `src/infrastructure/database/schema/migration-audit-trail.ts` (`storeSchemaChecksum`, `getStoredChecksum`) and its Drizzle tables (`drizzle/schema/migration-audit.ts`, `drizzle/schema-sqlite/migration-audit.ts`); the fast-path decision in `schema-initializer-execute.ts` declines while the stamp is older, and the backfill runs with the triggers suspended and `updated_at` untouched.

### Cross-References

- [`core.md`](./core.md) — the generated-column path that covers every formula the engine can maintain itself
- [`date-time.md`](./date-time.md) — the date functions whose volatility forces the trigger path
