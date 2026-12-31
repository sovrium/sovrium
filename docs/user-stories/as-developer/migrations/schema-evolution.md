# Schema Evolution

> **Feature Area**: Migrations - Schema Evolution
> **Schema**: `src/infrastructure/database/schema/schema-initializer-execute.ts` (the runtime schema-evolution engine) + `src/infrastructure/database/drizzle/migrate.ts` (the released-migration runner)
> **E2E Specs**: `specs/migrations/schema-evolution/`

---

## Overview

Sovrium provides automatic schema evolution capabilities that detect changes between the application configuration and the database schema. When changes are detected, Sovrium generates and executes the appropriate SQL migrations to update the database schema, all within a transaction for safety.

The schema-evolution behaviors are grouped by theme: structural changes (adding, removing, renaming fields and tables), field property modifications (type, constraints, defaults, options, required), index/view migrations, table recreation inside foreign-key graphs, table identity across config edits, and field identity across config edits.

The first three stories exercise **standalone** tables. The fourth covers what
happens when the table being migrated is part of a foreign-key graph and the
tables pointing at it hold rows — the shape a real application always has.

The fifth covers which physical table each config entry _is_. The first four all
assume that question is already settled. Table identity is resolved by
an `id` that is optional and, when omitted, assigned by array position, so inserting a
table in the middle of `tables:` must not read as a rename of the tables around it.

The sixth asks the same question one level down — which physical column each
field _is_ — and answers it the same way, with the same positional `id`. Adding a
field in the middle of `fields:` must not rename the columns around it.

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-STRUCTURE: Field and Table Structure Changes

**As a** developer,
**I want to** add, remove, and rename fields and tables,
**so that** I can evolve my data model's structure without losing existing data.

### Configuration

```yaml
# Before: tables with existing fields
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email

# After: add phone field
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
      - id: 2
        name: phone
        type: text
        required: false
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                               | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-ALTER-ADD-001    | Adds NOT NULL column to existing table                                                                                                                                                                  | ✅     |
| MIGRATION-ALTER-ADD-002    | Adds nullable column without NOT NULL constraint                                                                                                                                                        | ✅     |
| MIGRATION-ALTER-ADD-003    | Adds column with CHECK constraint for enum values                                                                                                                                                       | ✅     |
| MIGRATION-ALTER-ADD-004    | Adds column with default value applied to existing rows                                                                                                                                                 | ✅     |
| MIGRATION-ALTER-ADD-005    | Adds deleted_at TIMESTAMP NULL column with index                                                                                                                                                        | ✅     |
| MIGRATION-ALTER-ADD-006    | Preserves existing records as non-deleted (NULL)                                                                                                                                                        | ✅     |
| MIGRATION-ALTER-ADD-007    | A field added with `unique: true` to a populated table is enforced on both engines, existing rows keeping NULL                                                                                          | ✅     |
| MIGRATION-ALTER-ADD-008    | A required unique field added with a default that every existing row would share is refused, naming the table, the field and the value, and nothing is added                                            | ✅     |
| MIGRATION-ALTER-ADD-009    | A required field with no default, added to a table that holds rows, is refused before any statement runs, naming the table, the field and the row count, on both engines                                | ✅     |
| MIGRATION-ALTER-ADD-010    | A required field with a default, added to a table that holds rows, gives every existing row the default and ends NOT NULL, on both engines                                                              | ✅     |
| MIGRATION-ALTER-ADD-011    | A required field with no default is added NOT NULL to an empty table, on both engines                                                                                                                   | ✅     |
| MIGRATION-ALTER-ADD-012    | `created-at` and `updated-at` fields added to a table that holds rows take the moments each row already carries, and a `created-by` field names nobody on them, on both engines                         | ✅     |
| MIGRATION-ALTER-ADD-013    | `datetime` and `date` fields whose default is the current moment (`$now`, `$today`), added to a table that holds rows, give those rows the moment of the edit and each new row its own, on both engines | ✅     |
| MIGRATION-ALTER-REMOVE-001 | Removes column and preserves other columns                                                                                                                                                              | ✅     |
| MIGRATION-ALTER-REMOVE-002 | Preserves column order for remaining fields                                                                                                                                                             | ✅     |
| MIGRATION-ALTER-REMOVE-003 | Dropping a column drops the index the engine had derived for the view reading it                                                                                                                        | ✅     |
| MIGRATION-ALTER-REMOVE-004 | CASCADE drops foreign key constraint                                                                                                                                                                    | ✅     |
| MIGRATION-ALTER-REMOVE-005 | A `user` field is dropped from a populated table on both engines, keeping its rows, its other foreign keys and its unique constraints                                                                   | ✅     |
| MIGRATION-ALTER-REMOVE-006 | A `relationship` field is dropped from a populated table on both engines, keeping its rows, its other foreign keys and its unique constraints                                                           | ✅     |
| MIGRATION-ALTER-REMOVE-007 | On SQLite, a table rebuilt to drop a field keeps the indexes and triggers created by hand, except those naming the dropped column                                                                       | ✅     |
| MIGRATION-ALTER-REMOVE-008 | After a formula that gives text, or an autonumber, is removed, records are added and changed as before, on both engines                                                                                 | ✅     |
| MIGRATION-ALTER-RENAME-001 | Generates RENAME COLUMN instead of DROP+ADD via field ID                                                                                                                                                | ✅     |
| MIGRATION-ALTER-RENAME-002 | Automatically updates index reference on rename                                                                                                                                                         | ✅     |
| MIGRATION-ALTER-RENAME-003 | Preserves foreign key constraint on rename                                                                                                                                                              | ✅     |
| MIGRATION-ALTER-RENAME-004 | Handles CHECK constraint references after rename                                                                                                                                                        | ✅     |
| MIGRATION-RENAME-TABLE-001 | Preserves data, indexes, and constraints on rename                                                                                                                                                      | ✅     |
| MIGRATION-RENAME-TABLE-002 | Automatically updates foreign key references                                                                                                                                                            | ✅     |
| MIGRATION-RENAME-TABLE-003 | All indexes and constraints remain functional                                                                                                                                                           | ✅     |
| MIGRATION-RENAME-TABLE-004 | Migration fails with error and transaction rolls back                                                                                                                                                   | ✅     |

#### A unique field added to a populated table (MIGRATION-ALTER-ADD-007/-008)

Decision: DEC-502. `ALTER TABLE … ADD COLUMN` never carries `UNIQUE`. PostgreSQL adds the
constraint afterwards, in the unique-constraint sync that runs after the column changes; SQLite
changes an inline `UNIQUE` only by rebuilding the table. On both, a unique field added to a
populated table is unique once the start completes. A required unique field with a default
would give every existing row the same value, which no constraint can accept. The full contract
is in `US-TABLES-FIELD-TYPES-COMMON-UNIQUE`
(`docs/user-stories/as-developer/tables/field-types/common/unique.md`).

#### A field that starts at the current moment (MIGRATION-ALTER-ADD-013)

SQLite refuses `ALTER TABLE … ADD COLUMN` with a default that is worked out, on a table that
holds rows. Adding "noted at, now by default" to a table with records gives the same result on
both engines: each older row takes the moment of the edit, and the default is in place for the
new ones.

#### A foreign-key field dropped on SQLite (MIGRATION-ALTER-REMOVE-005/-006)

Decision: DEC-664.

A column that carries a foreign key, as every `user` and `relationship` field does, cannot
be removed by `ALTER TABLE … DROP COLUMN` on SQLite: the table's own `REFERENCES` clause
still names it, and SQLite refuses. PostgreSQL drops the column with its constraint
(`MIGRATION-ALTER-REMOVE-004`). On SQLite the field is removed by rebuilding the table
from the current configuration, the way SQLite reconciles a type or constraint
change: every remaining column keeps its values, and the table's other foreign keys and its
unique constraints are recreated and still enforced. Both criteria run on SQLite, then on
PostgreSQL as the control.

#### Hand-made indexes and triggers across a SQLite rebuild (MIGRATION-ALTER-REMOVE-007)

The rebuild above creates the new table from the configuration alone, so an index or a trigger
an operator created by hand on that table, outside the configuration, has to be carried over.

Before it runs, the rebuild reads the table's indexes and triggers from `sqlite_master`
and, once the new table is in place, replays those the engine did not create itself. An
object that names the dropped column cannot be replayed and is skipped; `sovrium migrate
--dry-run` lists each skipped object under the rebuild line (`CLI-MIGRATE-029`). PostgreSQL
drops a column in place and keeps the table's other indexes and triggers, so it is
unchanged.

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/field-and-table-structure-changes.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-1..3` (split for run-time); `-007` and `-008` are steps of `-1`; `REMOVE-005`, `-006` and `-007` are steps of `-2`

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-PROPERTIES: Field Property Modifications

**As a** developer,
**I want to** modify field types, constraints, default values, enum options, and required status,
**so that** I can evolve my data model's field properties as requirements change.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                        | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-MODIFY-CONSTRAINTS-001 | Adds CHECK constraint with range validation                                                                                                                                                                      | ✅     |
| MIGRATION-MODIFY-CONSTRAINTS-002 | Drops old and adds new CHECK with updated max                                                                                                                                                                    | ✅     |
| MIGRATION-MODIFY-CONSTRAINTS-003 | Migration fails with invalid existing data                                                                                                                                                                       | ✅     |
| MIGRATION-MODIFY-CONSTRAINTS-004 | Drops constraint to remove validation                                                                                                                                                                            | ✅     |
| MIGRATION-MODIFY-CONSTRAINTS-005 | A range change on a PostgreSQL table that links to itself rebuilds the table, keeps every link and the foreign key with its onDelete rule, and leaves no constraint named after the temporary table              | ✅     |
| MIGRATION-MODIFY-DEFAULT-001     | Sets default value on column                                                                                                                                                                                     | ✅     |
| MIGRATION-MODIFY-DEFAULT-002     | Changes default value on column                                                                                                                                                                                  | ✅     |
| MIGRATION-MODIFY-DEFAULT-003     | Drops default from column                                                                                                                                                                                        | ✅     |
| MIGRATION-MODIFY-DEFAULT-004     | A datetime column whose stored default is the text an earlier version wrote for `$now` takes the moment of writing on the next start, keeps the rows already holding the text, and a later start changes nothing | ✅     |
| MIGRATION-MODIFY-OPTIONS-001     | Drops old CHECK and adds new with additional value                                                                                                                                                               | ✅     |
| MIGRATION-MODIFY-OPTIONS-002     | Drops old CHECK and adds new without removed value                                                                                                                                                               | ✅     |
| MIGRATION-MODIFY-OPTIONS-003     | Migration fails when existing data uses removed option                                                                                                                                                           | ✅     |
| MIGRATION-MODIFY-OPTIONS-004     | Adds CHECK constraint with JSONB validation                                                                                                                                                                      | ✅     |
| MIGRATION-MODIFY-OPTIONS-005     | A new option is accepted after an edit that also adds or renames another field of the same table, on both engines                                                                                                | ✅     |
| MIGRATION-MODIFY-OPTIONS-006     | Removing an option no row holds from a PostgreSQL table that links to itself boots, refuses the removed option, and keeps every row, every link and the foreign key with its onDelete rule                       | ✅     |
| MIGRATION-MODIFY-OPTIONS-007     | With `allowDestructive`, removing an option rows hold clears it from them on both engines: an optional field is emptied, a required one takes its default, a list keeps its other entries                        | ✅     |
| MIGRATION-MODIFY-REQUIRED-001    | Sets NOT NULL on column                                                                                                                                                                                          | ✅     |
| MIGRATION-MODIFY-REQUIRED-002    | Migration fails without default when data exists                                                                                                                                                                 | ✅     |
| MIGRATION-MODIFY-REQUIRED-003    | Sets default, backfills NULL values, then sets NOT NULL                                                                                                                                                          | ✅     |
| MIGRATION-MODIFY-REQUIRED-004    | Drops NOT NULL from column                                                                                                                                                                                       | ✅     |
| MIGRATION-MODIFY-REQUIRED-005    | Required set over a NULL refuses the boot on sqlite and stays revertible                                                                                                                                         | ✅     |
| MIGRATION-MODIFY-TYPE-001        | Alters column type to TEXT                                                                                                                                                                                       | ✅     |
| MIGRATION-MODIFY-TYPE-002        | Alters column type to VARCHAR with truncation                                                                                                                                                                    | ✅     |
| MIGRATION-MODIFY-TYPE-003        | Alters column type to NUMERIC with precision                                                                                                                                                                     | ✅     |
| MIGRATION-MODIFY-TYPE-004        | Alters column type to INTEGER with casting                                                                                                                                                                       | ✅     |
| MIGRATION-MODIFY-TYPE-005        | Alters column type to TIMESTAMPTZ with casting                                                                                                                                                                   | ✅     |
| MIGRATION-MODIFY-TYPE-006        | Migration fails with data conversion error, rolls back                                                                                                                                                           | ✅     |
| MIGRATION-MODIFY-TYPE-014        | On PostgreSQL, a deploy that only adds a form over an existing single-attachment column changes that column to JSONB, each stored file key becoming `{"key": …}` and a missing file staying NULL                 | ✅     |
| MIGRATION-MODIFY-TYPE-015        | On PostgreSQL, a deploy that adds such a form and also edits the same table boots instead of aborting: the change to JSONB carries an explicit conversion, and an empty value becomes NULL                       | ✅     |
| MIGRATION-MODIFY-DISPLAY-001     | Display-only property edit emits no DDL (sqlite)                                                                                                                                                                 | ✅     |
| MIGRATION-MODIFY-DISPLAY-002     | Display-only edit boots a populated FK graph (sqlite)                                                                                                                                                            | ✅     |
| MIGRATION-MODIFY-DISPLAY-003     | Display-only property edit emits no DDL (postgres)                                                                                                                                                               | ✅     |

#### A form changes an attachment column's storage (MIGRATION-MODIFY-TYPE-014/-015)

Decision: DEC-416. A `single-attachment` column stores a bare file key in `VARCHAR(255)`. When a
top-level form references it, the engine turns on `storeMetadata`
(`apply-schema-defaults.ts`), which makes the column `JSONB`.

- **A form-only edit migrates the column (-014)**, although `app.tables` itself did not change.
- **An edit that also changes the table converts it too (-015).**

The conversion keeps every row readable by the attachment reader, which promotes an
object carrying `key` to `{ key, url… }`: a stored key `k` becomes `{"key": k}`;
NULL and the empty string (no file) become NULL. SQLite rebuilds the table and
stores both shapes as TEXT.

#### Display-only properties are not schema

A currency field carries both column-affecting properties (`precision`, which
becomes the SQL scale in `NUMERIC(18+p, p)`) and **display-only** ones
(`currency`, `symbolPosition`, `negativeFormat`, `thousandsSeparator`) that are
read solely by `src/domain/kernel/format/currency-format.ts` and have no column
consequence whatsoever.

A display-only edit performs **no DDL at all**: a cosmetic change never rewrites the
table. `PRAGMA schema_version` / `pg_catalog` bump counts are the observable, asserted
against an unchanged-config control boot, so the assertion self-calibrates against whatever
idempotent DDL a normal boot does.

#### A rebuild of a table that links to itself on PostgreSQL (MIGRATION-MODIFY-OPTIONS-006, MIGRATION-MODIFY-CONSTRAINTS-005)

A change of a column's check (an option removed from a single-select, a range widened) rebuilds the table through `<table>_migration_temp`.

A rebuild keeps a table's link to itself as it keeps every other link: the rows and their links survive, the foreign key references the rebuilt table under its own name with its onDelete rule, and no constraint keeps the temporary table's name.

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/field-property-modifications.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-1..3` (split for run-time), `-REGRESSION-4` (display-only no-op), `-REGRESSION-5` (sqlite required-flag rebuild)
- **Differ**: `src/infrastructure/database/schema-migration/migration-statements.ts` (`isTableDefinitionUnchanged`, `canonicalize`)
- **Display-only consumers**: `src/domain/kernel/format/currency-format.ts`; field schema at `src/domain/models/app/tables/fields/field-types/currency-display.ts`
- **Sibling story**: the cross-dialect pre-flight that scans existing rows before a type change is `US-MIGRATIONS-SCHEMA-EVOLUTION-TYPE-PREFLIGHT` below (`MIGRATION-MODIFY-TYPE-007` … `-013`)

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-TYPE-PREFLIGHT: Field Type Changes Over Populated Rows

**As a** developer changing a field's type on a table that already holds data,
**I want to** be refused, identically on both engines, when an existing row cannot be represented in the new type,
**so that** an edit I validated against the SQLite default cannot silently corrupt my data there and then abort the boot on the Postgres I deploy to.

### Why this is a separate story from PROPERTIES

`PROPERTIES` covers edits that change what a column ACCEPTS — a CHECK constraint, a default, an enum option set, a NOT NULL flag, and the `ALTER COLUMN … TYPE … USING` DDL Postgres emits for a type change. This story covers a different question with its own decision record (DEC-108): before rebuilding a table, does the engine SCAN the existing rows and REFUSE when a value cannot survive the conversion?

Emitting the right DDL for a type change, and deciding whether the existing DATA can survive one, are independent. `MIGRATION-MODIFY-TYPE-001` … `-006` stay in `PROPERTIES` because they pin the DDL; `-007` … `-013` are here because they pin the pre-flight.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                            | Status |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-MODIFY-TYPE-007 | sqlite refuses the type change when a row cannot convert, naming table, column, target type and rows                 | ✅     |
| MIGRATION-MODIFY-TYPE-008 | The refused type change alters nothing: rows, storage types and declared column type all survive                     | ✅     |
| MIGRATION-MODIFY-TYPE-009 | The refusal is recoverable: reverting the field type boots cleanly with every row intact                             | ✅     |
| MIGRATION-MODIFY-TYPE-010 | Values that can convert still convert, and NULL stays NULL                                                           | ✅     |
| MIGRATION-MODIFY-TYPE-011 | Refuses the empty string, which javascript would silently read as zero                                               | ✅     |
| MIGRATION-MODIFY-TYPE-012 | Parity: the same edit over the same rows refuses on both dialects and changes nothing on either                      | ✅     |
| MIGRATION-MODIFY-TYPE-013 | The scan is column-scoped: a rebuild copies an unchanged column verbatim, prose and all                              | ✅     |
| MIGRATION-MODIFY-TYPE-016 | On PostgreSQL, a table rebuild that also changes a field from integer to number keeps every value                    | ✅     |
| MIGRATION-MODIFY-TYPE-017 | On PostgreSQL, a rebuild over a value the new type cannot hold is refused, naming table and column                   | ✅     |
| MIGRATION-MODIFY-TYPE-019 | On PostgreSQL, a json field that becomes a long text keeps what each record holds, as text                           | ✅     |
| MIGRATION-MODIFY-TYPE-018 | With `allowDestructive`, a type change keeps each value the new type can hold and clears the others, on both engines | ✅     |
| MIGRATION-MODIFY-TYPE-020 | A value the new type holds only in part is asked about, alike in the dry run, an AI tool and the start (list below)  | ✅     |

### Both engines refuse a field type change a row cannot survive

`generateColumnReshapeStatements` returns `[]` on SQLite — the engine deliberately never
emits `ALTER COLUMN` there, because support for it is version-dependent (none at SQLite
3.51, nullability only at 3.53), so recreate-and-copy is the one path that behaves
identically on every host; the full account lives in that function's comment in
`src/infrastructure/database/schema-migration/migration-statements.ts` — so a
column-reshaping edit falls through to
`recreateTableWithDataEffect`: create `<table>_migration_temp` from the NEW schema,
`INSERT … SELECT` into it by NAME-matched columns, drop the original, rename. Postgres
emits `ALTER COLUMN … TYPE … USING …` instead. The mechanisms differ; the OUTCOME does not:

| Same edit, same rows                             | Postgres                                        | SQLite                                                                     |
| ------------------------------------------------ | ----------------------------------------------- | -------------------------------------------------------------------------- |
| `single-line-text` → `integer`, one row is prose | Boot aborts, `invalid input syntax` (TYPE-006)  | Boot aborts, naming the offending rows (TYPE-007)                          |
| `required: true` over a column holding NULL      | Boot aborts, `violates not-null` (REQUIRED-002) | Boot aborts, `NOT NULL constraint failed` on the temp table (REQUIRED-005) |

That parity is what `MIGRATION-MODIFY-TYPE-007` … `-013` specify. SQLite's type **affinity** does
not reject (a value it cannot convert is stored as is), so the check is the engine's own: an
operator who develops on SQLite, the zero-config default, meets the refusal there, before the
Postgres they deploy on.

**The contract.** Before rebuilding a table, SQLite scans the existing rows
of every column whose declared type is CHANGING and refuses the boot when a value cannot be
represented in the new type, naming the table, the column, the target type and the offending
row ids. It refuses rather than coercing, truncating or quarantining; it changes nothing;
and reverting the field type boots cleanly with every row intact. Values that CAN convert
still convert, `NULL` stays `NULL`, and a rebuild triggered by anything other than a type
change scans nothing — a column whose type is unchanged is copied verbatim, prose and all.

Two boundaries worth stating, because both are easy to get wrong:

- **The convertibility oracle is Postgres's own input function, not JavaScript's.**
  `Number('')` is `0` and `Number('3.9')` is `3.9`, while `''::integer` and `'3.9'::integer`
  both raise `invalid input syntax`. Both are therefore REFUSED, which is why the empty
  string gets its own criterion (`-011`) instead of being folded in with prose.
- **The refusal is SQLite-only.** Postgres refuses at driver level and
  `MIGRATION-MODIFY-TYPE-006` pins that wording. The objective is parity of OUTCOME, not of
  message.

Decided in `docs/user-stories/decisions.md` (DEC-108).

### A value kept only in part is asked about (MIGRATION-MODIFY-TYPE-020)

A price of 19.99 made a whole number keeps no cents, and a moment made a day keeps no hour. That
part is lost as surely as a value that does not fit, so it is judged with it: without
`allowDestructive: true` the start, `sovrium migrate --dry-run` and an AI tool's write of the file
stop before anything is written, with the same count and the same values named; in the app's window
the person is asked first. Once allowed, the record keeps the nearest value the new type can hold.
Another spelling of the same value (`007` as 7, `3.00` as 3) loses nothing and asks nothing. The
rule is the same on both engines, and the list is closed:

| From                                | To                                          | What goes, and is asked about                   | Held after a yes             |
| ----------------------------------- | ------------------------------------------- | ----------------------------------------------- | ---------------------------- |
| `decimal`, `currency`, `percentage` | `integer`, `rating`, `progress`, `duration` | A fraction                                      | The nearest whole one        |
| `datetime`                          | `time`                                      | The day, always                                 | The hour, in UTC             |
| `datetime`                          | `date`                                      | The hour, unless midnight in UTC                | The day, in UTC              |
| Text, choice or choices (1)         | `date`                                      | The hour, unless midnight in UTC                | The day, in UTC              |
| Text, choice or choices (1)         | `time`, `datetime`                          | A fraction of a second finer than a millisecond | The same, to the millisecond |

(1) `single-line-text`, `long-text`, `rich-text`, `email`, `url`, `phone-number`, `single-select`,
`status`, `multi-select`.

SQLite can hold a value its own type cannot read, left as it was typed by an earlier change of kind:
`2.5` in a `checkbox`, `soon` in a `date`. The next change judges such a value by the text it holds,
not by the type the field had: a price of 2.5 that becomes a checkbox, then a price again, is 2.5.

The other pairs, in one word each. **Covered**, by the values that do not fit
(`MIGRATION-MODIFY-TYPE-018`): a text with a fraction to a whole number, a text holding a day and an
hour to a `time`, several choices to one, a choice taken out of the list. **Unchanged**, since nothing
goes: a long or a rich text to a short one that still holds it, a `decimal` to a `currency` or a
`percentage` and back at the same precision, a `duration` to an `integer`. **Unchanged, known limits**:
a lower `precision`, which PostgreSQL rounds to without a question and SQLite does not apply; a long
text over 255 characters made a short one, which PostgreSQL cuts there and SQLite keeps; a lower
`max` or `maxLength`, and on PostgreSQL a `decimal` to a `checkbox`, which the start refuses with
nothing lost and the dry run does not announce. Decided in DEC-2198, point 15.

### A PostgreSQL rebuild keeps a retyped column's values (MIGRATION-MODIFY-TYPE-016, -017)

On PostgreSQL a field type change is normally an in-place `ALTER COLUMN … TYPE … USING …`.
When the same edit also changes something only a rebuild can apply (a formula's text is
enough), the engine rebuilds the table instead: create `<table>_migration_temp`, copy the
rows, swap.

The contract: a rebuild copies every column the old and new tables share by name, a retyped
column through the same conversion the in-place change uses, so `integer` → `number` keeps
every value (`-016`). A value the new type cannot hold refuses the migration and the boot
before anything is written, naming the table and the column; the operator cleans the row
or reverts the edit, exactly as with the SQLite pre-flight above (`-017`). A column is never
dropped from the copy to make the rebuild go through. A rebuild with no type change copies
every column (`-013`, and the unchanged `label` column of `-016`).

The `sovrium migrate --check` / `--dry-run` half is
`CLI-MIGRATE-045` in `US-CLI-MIGRATE-COMMAND`. Decided in DEC-1815.

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/field-type-changes-over-populated-rows.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-6` (keeps its historical id — renaming it would break the `passingSpecIds` link)
- **Recreate decision site**: `src/infrastructure/database/table-operations/table-effects.ts` (`migrateExistingTableEffect`, `reconcileTableStructure` — where DEC-108 places the pre-flight)
- **Column copy**: `src/infrastructure/database/table-operations/migration-utils.ts` (`getCompatibleColumns`)
- **Refusal-probe precedent**: `src/infrastructure/database/drizzle/account-issuer-preflight.ts`, `.../oauth-client-id-preflight.ts` (same shape, different layer — see DEC-108)
- **Sibling story**: the DDL half of a type change is `US-MIGRATIONS-SCHEMA-EVOLUTION-PROPERTIES` above (`MIGRATION-MODIFY-TYPE-001` … `-006`)

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-INDEXES-VIEWS: Index and View Migrations

**As a** developer,
**I want to** manage field-level unique constraints, indexes, table-level unique constraints, and database views,
**so that** I can optimize query performance and provide read-only access to derived data.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                             | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-MODIFY-FIELD-UNIQUE-001 | Adds unique constraint on column                                                                                                      | ✅     |
| MIGRATION-MODIFY-FIELD-UNIQUE-002 | Migration fails with unique violation, rolls back                                                                                     | ✅     |
| MIGRATION-MODIFY-FIELD-UNIQUE-003 | Drops unique constraint from column                                                                                                   | ✅     |
| MIGRATION-MODIFY-INDEX-001        | Creates btree index on specified field                                                                                                | ✅     |
| MIGRATION-MODIFY-INDEX-002        | One composite index is built on the next start once a view filters on one field and sorts by another                                  | ✅     |
| MIGRATION-MODIFY-INDEX-003        | The index derived from a view is dropped on the next start once the view that read the field is removed                               | ✅     |
| MIGRATION-MODIFY-INDEX-004        | The one-field derived index is replaced by the composite one on the next start once the view also sorts                               | ✅     |
| MIGRATION-MODIFY-INDEX-005        | Drops regular index and creates unique index                                                                                          | ✅     |
| MIGRATION-MODIFY-INDEX-006        | The index of a field a view starts reading is built on a table already holding records, the index left valid and the table writable   | ✅     |
| MIGRATION-MODIFY-INDEX-007        | Every index an earlier version made from `indexed` or `indexes` is kept on the first start of a config without them                   | ✅     |
| MIGRATION-MODIFY-UNIQUE-001       | Creates unique constraint on table                                                                                                    | ✅     |
| MIGRATION-MODIFY-UNIQUE-002       | Drops unique constraint from table                                                                                                    | ✅     |
| MIGRATION-MODIFY-UNIQUE-003       | Creates multi-column unique constraint                                                                                                | ✅     |
| MIGRATION-MODIFY-UNIQUE-004       | Migration fails with data validation error, rolls back                                                                                | ✅     |
| MIGRATION-MODIFY-UNIQUE-005       | Drops old and adds new composite constraint                                                                                           | ✅     |
| MIGRATION-VIEW-001                | Creates view for read-only access                                                                                                     | ✅     |
| MIGRATION-VIEW-002                | Drops view when removed                                                                                                               | ✅     |
| MIGRATION-VIEW-003                | Alters view via drop and create                                                                                                       | ✅     |
| MIGRATION-VIEW-004                | Creates materialized view                                                                                                             | ✅     |
| MIGRATION-VIEW-005                | A materialized view is recomputed by a start that migrates a table it reads, and keeps its rows through a start that migrates nothing | ✅     |
| MIGRATION-VIEW-006                | Drops view cascade                                                                                                                    | ✅     |
| MIGRATION-VIEW-SQLITE-001         | A view declared `materialized` boots on the SQLite default engine and is queryable                                                    | ✅     |
| MIGRATION-VIEW-007                | A view whose id is a SQL keyword (`all`, `order`) boots and reads its rows, on both engines                                           | ✅     |

### `materialized: true` On The Default Engine (MIGRATION-VIEW-SQLITE-001)

SQLite has no materialized view, so `materialized: true` creates a plain view there: a
configuration that validates boots on the engine the operator runs.

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/index-and-view-migrations.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-1..3` (split for run-time), and `-4` for view ids that are SQL keywords

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA: View-Backed Table Data Preservation

**As a** developer whose tables carry `lookup`, `rollup` or `count` fields,
**I want to** change my config without losing the rows those tables hold,
**so that** evolving the schema is not a data-destroying operation.

### How a view-backed table is stored

A table carrying a `lookup`, `rollup` or `count` field is not stored as one
relation. `shouldUseView` is true for it, so the rows live in a physical table
`<name>_base` while the config name `<name>` becomes a VIEW over it, made
writable by INSTEAD OF triggers. The `_base` suffix is an engine-internal
decision; nothing in the config mentions it.

The migration treats that table as the config's own:

- **The migration never drops a table the config owns.** The config owns every table it
  declares, the `<name>_base` behind each view-backed table, and every junction table its
  many-to-many relationships imply (named after the two tables, source first:
  `intervenants_programmes` for an `intervenants` table linking to `programmes`).
- **Adding the first lookup to a plain table** keeps its rows: the table is renamed to
  `<name>_base` before the view takes its name.
- **A config edit that touches only another table** leaves a view-backed table and its rows as
  they are, although the checksum covers the whole of `app.tables`.

### Changing a view-backed table itself

An edit of a view-backed table addresses its physical table:

- **Adding a field** (a `datetime`, say) adds the column to `<name>_base` and
  rebuilds the view over it. The rows keep their ids, their `created_at` and
  their relationship values.
- **Removing a plain field** (with the table's `allowDestructive: true`) drops
  the column from `<name>_base`. The view is dropped FIRST and rebuilt after:
  both engines refuse to drop a column a view still selects.
- **Removing the last `lookup`/`rollup`/`count` field** turns the table back
  into a plain one: the view is dropped and `<name>_base` is RENAMED to
  `<name>`. A rename, never a copy — sequences, foreign keys and rows move with
  it.
- A computed field is never a physical column. Adding a second lookup changes
  nothing on `<name>_base`; only the view is rebuilt.

**Renaming a view-backed table** renames its `<name>_base` with it, so the rows follow
(MIGRATION-VIEW-BACKED-DATA-008).

### A view follows the engine, not only the config

A view-backed table's view is derived: the engine writes its SQL from the
config, and a change to that SQL is a new definition for the SAME config. The boot rebuilds a
view whenever the definition it would generate differs from the installed one, even when the
checksum of `app.tables` matches (MIGRATION-VIEW-BACKED-DATA-009): an operator who upgrades the
binary without editing the config reads the current definition.

### Computed fields on a scope table (010, 011)

A table listed in `auth.scopeTables` is keyed by a generated text id so a
grant can name its records. A computed field makes the same table view-backed.
The two rules compose: the physical `<name>_base` table is the one keyed
by text — its id is generated on insert through the view, never left empty —
and the views, junctions and foreign keys built around it are built from the
same effective table definitions. When the computed field is removed and the
rows move back into a plain table, every table linking to them points at that
table, never at the `<name>_base` that is gone.

### Declared table views stay standing through table DDL (012-017)

A declared table view (`views:` entries with `sorts`, `groupBy`, `filters` or
`fields`) is a database VIEW over its table — over the engine's lookup view
when the table is view-backed. SQLite re-checks every view of the schema when it renames or
drops a column, and PostgreSQL refuses to change the type of a column a view selects, so the
declared views are set aside before a table changes and rebuilt after it.

The invariant: a migration that changes a table's columns, on either engine,
leaves every declared table view of the app existing and answering what it
declares — the same rows, in the declared order — once the boot completes.

### A table that gains a lookup and a formula in one boot (018, 019)

A plain table becomes view-backed by a RENAME of `<name>` to `<name>_base`. PostgreSQL's update
trigger names no table in its body; SQLite's does, so the triggers the engine wrote for the
plain table are dropped at the rename and written again for the new physical table.

The invariant: after a
table changes topology, every trigger on its physical table addresses that
table — a rename never leaves a trigger naming a relation that is gone or is
a view.

### A worked-out field and a column of its name (024, 025)

On SQLite, a typed field replaced by a lookup of the same
name can leave the typed column in `<name>_base`. The view selects every column of that
table, then the lookup, so one name is given twice. The view gives each declared
field once: a worked-out field shows what it works out, under its own name, from the
first start and with nothing edited. The column stays in the table as it is; no
start drops it unasked. PostgreSQL never holds such a table: it refuses a view that
gives one name twice.

When a formula then takes the lookup's place, it needs that column, and the values in
it would go: the start asks, as for any field whose values an edit deletes (025).

### The invariant

A migration either preserves every row of a view-backed table — and every link
of a many-to-many relationship — or refuses before writing anything. "Reported
success with an emptied table" is never an acceptable outcome, on either engine.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                 | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-VIEW-BACKED-DATA-001 | Adding the first lookup field to a populated table preserves its rows                                                                                                                                                                                     | ✅     |
| MIGRATION-VIEW-BACKED-DATA-002 | A config edit touching only another table preserves a view-backed table's rows                                                                                                                                                                            | ✅     |
| MIGRATION-VIEW-BACKED-DATA-003 | On SQLite the migration completes rather than aborting, and dropping the view by hand loses no rows                                                                                                                                                       | ✅     |
| MIGRATION-VIEW-BACKED-DATA-004 | Removing the last lookup field moves the rows back into a plain table, on both engines                                                                                                                                                                    | ✅     |
| MIGRATION-VIEW-BACKED-DATA-005 | Adding a datetime field to a populated view-backed table keeps its rows, ids, creation dates and relationships, on both engines                                                                                                                           | ✅     |
| MIGRATION-VIEW-BACKED-DATA-006 | Removing a plain column from a view-backed table keeps its rows and leaves the view readable                                                                                                                                                              | ✅     |
| MIGRATION-VIEW-BACKED-DATA-007 | Many-to-many links survive a config edit that touches another table, on both engines                                                                                                                                                                      | ✅     |
| MIGRATION-VIEW-BACKED-DATA-008 | Renaming a view-backed table keeps its rows                                                                                                                                                                                                               | ✅     |
| MIGRATION-VIEW-BACKED-DATA-009 | A boot with an unchanged config rebuilds a lookup view whose installed definition is not the one the engine generates, on both engines — an engine upgrade reaches the views of an app whose config did not move                                          | ✅     |
| MIGRATION-VIEW-BACKED-DATA-010 | A `count`, `rollup` or `lookup` field on a table listed in `auth.scopeTables` leaves its inserts working: each new record is keyed by a generated text id, on both engines                                                                                | ✅     |
| MIGRATION-VIEW-BACKED-DATA-011 | Removing that computed field again moves the rows back into a plain table, and inserts into it and into every table linking to it keep working, on both engines                                                                                           | ✅     |
| MIGRATION-VIEW-BACKED-DATA-012 | Renaming a field of another table leaves the app starting, every row intact and a declared table view over a view-backed table answering in its declared order, on both engines                                                                           | ✅     |
| MIGRATION-VIEW-BACKED-DATA-013 | Removing a field of another table leaves the app starting, every row intact and a declared table view over a view-backed table answering in its declared order, on both engines                                                                           | ✅     |
| MIGRATION-VIEW-BACKED-DATA-014 | Rebuilding another table (a field made required) leaves the app starting, its unique values enforced and a declared table view over a view-backed table answering, on both engines                                                                        | ✅     |
| MIGRATION-VIEW-BACKED-DATA-015 | Renaming a field of the view-backed table itself leaves the app starting and its declared table view answering, renamed column included, on both engines                                                                                                  | ✅     |
| MIGRATION-VIEW-BACKED-DATA-016 | Removing a field of a plain table leaves its declared table view answering the same rows in the declared order, on both engines                                                                                                                           | ✅     |
| MIGRATION-VIEW-BACKED-DATA-017 | Changing the type of a field of a plain table leaves its declared table view answering the same rows in the declared order, on both engines                                                                                                               | ✅     |
| MIGRATION-VIEW-BACKED-DATA-018 | Adding a lookup field and a formula field to a populated plain table that has a datetime field, in one boot, starts the app and keeps its rows, dates, lookups and formula values, on both engines                                                        | ✅     |
| MIGRATION-VIEW-BACKED-DATA-019 | After a table gains a lookup field and a formula field in one boot, updating one of its records saves the change and moves its update time on, on both engines                                                                                            | ✅     |
| MIGRATION-VIEW-BACKED-DATA-020 | On SQLite, a boot with an unchanged config removes the update trigger an earlier release left on a view-backed table, still written for the name its lookup view now holds, and updating a record then saves the change and moves its update time on      | ✅     |
| MIGRATION-VIEW-BACKED-DATA-021 | On SQLite, a boot with an unchanged config removes the update trigger an earlier release left on a table whose last lookup was removed, still written for its former base table, and updating a record then saves the change and moves its update time on | ✅     |
| MIGRATION-VIEW-BACKED-DATA-022 | A table that gains its first lookup or loses its last one keeps the limits its config sets (`unique` on a field, `maxPerTarget`), and follows them when they are raised or taken off, on both engines                                                     | ✅     |
| MIGRATION-VIEW-BACKED-DATA-023 | On SQLite, a column that only ever held worked-out results goes without asking when the table is copied, and the field shows what it works out                                                                                                            | ✅     |
| MIGRATION-VIEW-BACKED-DATA-024 | On SQLite, a worked-out field shows what it works out, under its own name, when its table also holds a column of that name: from the first start, nothing edited                                                                                          | ✅     |
| MIGRATION-VIEW-BACKED-DATA-025 | On SQLite, a formula that takes the place of a lookup is asked about when its table also holds a column of that name with values typed in it; until the table allows it, nothing changes                                                                  | ✅     |

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/view-backed-table-data-preservation.spec.ts`
- **Regression**: `MIGRATION-VIEW-BACKED-DATA-REGRESSION` (runs under `eachDialect`)
- **Schema**: `src/domain/models/app/tables/fields/field-types/relational/lookup-field.ts`
- **Installed view definitions** (009): the generated view SQL (`generateLookupViewSQL`, `src/infrastructure/database/lookup/lookup-view-generators.ts`) is compared with the installed definition on the boot that skips the migration, and what differs is recreated, its triggers with it on SQLite, where dropping a view drops its `INSTEAD OF` triggers
- **Triggers across a change of topology** (018-021): `reconcileViewTopology` drops the triggers written for the former relation through `dropStaleRenamedTriggers`; `isEngineTriggerNamedAfter` tells an engine trigger named after another relation, on a boot with an unchanged config too

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-FK-SAFETY: Table Recreation Inside Foreign Key Graphs

**As a** developer whose tables reference each other,
**I want to** change a column on a table that other populated tables point at,
**so that** I can evolve a real, related data model without my application refusing to start.

### How a column change is applied on SQLite

The engine never emits `ALTER COLUMN` on SQLite — support for it is
version-dependent (none at SQLite 3.51, nullability only at 3.53), so
recreate-and-copy is the one path that behaves identically on every host; see the
`generateColumnReshapeStatements` comment in
`src/infrastructure/database/schema-migration/migration-statements.ts`. Every
column-affecting change on SQLite is therefore
reconciled by `recreateTableWithDataEffect`
(`src/infrastructure/database/table-operations/migration-utils.ts`): create a
`<table>_migration_temp`, copy the rows, `DROP TABLE <table>`, rename the temp
into place.

That sequence runs inside `runSqliteSchemaTransaction`
(`src/infrastructure/database/sql/dialect-ddl.ts`). `DROP TABLE` on a parent performs an implicit
delete of its rows, which `PRAGMA defer_foreign_keys` postpones but does not exempt, and
`PRAGMA foreign_keys = OFF` is a no-op inside an open transaction, so the pragma is set **before**
`BEGIN`. The criteria assert observable behavior — rows preserved, constraints still enforced — and
not the pragma.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                    | Status |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| MIGRATION-RECREATE-FK-001 | Column change on a parent table with populated children boots (sqlite)                                                                                                                                       | ✅     |
| MIGRATION-RECREATE-FK-002 | Child FK is still enforced after the parent is recreated (sqlite)                                                                                                                                            | ✅     |
| MIGRATION-RECREATE-FK-003 | Control: same change with zero child rows boots (sqlite)                                                                                                                                                     | ✅     |
| MIGRATION-RECREATE-FK-004 | Multi-level FK chain survives recreation of the root parent (sqlite)                                                                                                                                         | ✅     |
| MIGRATION-RECREATE-FK-005 | Same change preserves rows and FK constraints on postgres                                                                                                                                                    | ✅     |
| MIGRATION-RECREATE-FK-006 | A genuinely failing migration names the offending table in the error                                                                                                                                         | ✅     |
| MIGRATION-RECREATE-FK-007 | A populated table carrying a lookup and a unique field is rebuilt twice in a row (two CHECK constraints added) without colliding on a constraint name, keeping its row and every constraint, on both engines | ✅     |
| MIGRATION-RECREATE-FK-008 | A table linked many-to-many is rebuilt (a CHECK constraint added) and the link table keeps its link and a foreign key on each of the two tables, on both engines                                             | ✅     |
| MIGRATION-RECREATE-FK-009 | Two tables linking to each other by optional many-to-one fields keep both foreign keys enforced on a fresh SQLite database, as a link outside a loop is                                                      | ✅     |
| MIGRATION-RECREATE-FK-010 | A PostgreSQL table that links to itself and that another table links to is rebuilt keeping every row, its link to itself with its onDelete rule, and the other table's key                                   | ✅     |
| MIGRATION-RECREATE-FK-011 | A table a migration rebuilds never issues again the id of a record deleted for good before the rebuild, on both engines                                                                                      | ✅     |

### A rebuild re-scopes every constraint name of a view-backed table (MIGRATION-RECREATE-FK-007)

A table carrying a lookup keeps its rows in `<name>_base` under a `<name>` view.
Its unique constraint is still named after the configured table —
`orders_code_key`, not `orders_base_code_key`. The rebuild
re-scopes every constraint name the table's DDL emits — those named after the
physical relation and those named after the configured table — and restores each
to its canonical name after the swap, so the next rebuild does not collide
either; the spec rebuilds twice in a row to pin that.

### A rebuild keeps the link table's keys (MIGRATION-RECREATE-FK-008)

A rebuild on PostgreSQL ends in `DROP TABLE <table> CASCADE`, and CASCADE takes
every foreign key that references the table, the many-to-many link table's among
them. Each missing link-table key is restored after the link tables are ensured, so a rebuild,
and a table rename, keep it.

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/table-recreation-inside-foreign-key-graphs.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION`, `MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION-2` (the view-backed rebuild), `MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION-3` (the link-table keys)
- **Contract decision**: `docs/user-stories/decisions.md` — DEC-230
- **Recreate**: `src/infrastructure/database/table-operations/migration-utils.ts` (`recreateTableWithDataEffect`, `finalizeTableRecreation`)
- **Transaction / pragma**: `src/infrastructure/database/sql/dialect-ddl.ts` (`runSqliteSchemaTransaction`, `openSqliteDdlDatabase`)
- **Error site**: `src/infrastructure/database/schema/schema-initializer-execute.ts` (`executeSchemaInitSqlite`)
- **Cross-dialect FK assertions**: `getForeignKeyColumns` from `specs/fixtures/catalog-helpers.ts`
- **Migration immutability** (`docs/infrastructure/database/drizzle.md`)

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-IDENTITY: Table Identity Across Config Edits

**As a** developer growing an existing application,
**I want to** add a new table anywhere in my `tables:` list,
**so that** I can organise my config the way my data model reads, without the tables around the insertion point being mistaken for each other.

### What an `id` decides

`detectTableRenames` (`src/infrastructure/database/schema-migration/rename-detection.ts`)
pairs the stored schema snapshot against the current config **by table `id`**:
same id + different name is read as a rename and emitted as
`ALTER TABLE <old> RENAME TO <new>` by `renameTablesIfNeeded`.

Table `id` is **optional**. When it is omitted, `autoGenerateTableIds`
(`src/domain/models/app/tables/table-transforms-service.ts`) assigns `maxId + 1, +2, …` in
**array order**, so for a config that declares no ids the id simply _is_ the
array order, so for a config that declares no ids the id simply _is_ the
array position. Inserting a table anywhere but the END of `tables:` shifts every
id after it, and that shift is not a rename. A hand-written config usually declares
**no `id` at all**.

### The invariant

A table whose name is still present in the **current** config has not been
renamed, whatever its id says. In a genuine rename the old name is gone from the config.

Where that test cannot decide — two tables **exchanging** names in one edit, so
both old names survive — Sovrium **refuses** with a diagnostic naming both
tables rather than guess a rename order.

### A table replaced by another in an id-less config

The author deletes `orders` and declares `report_requests` in its place, with no ids: both get the
positional id 1, the old name has left the config and the new one is new.

An id the author never wrote is not evidence that two entries are the same table
(DEC-227). Without an explicit id, a name change is a drop and a create — and a
boot never drops a populated table, so replacing a populated table is refused,
naming that table and pointing at the explicit `id` that turns the edit into a
rename. An explicit, stable id keeps renaming
(`MIGRATION-TABLE-IDENTITY-007`, `MIGRATION-RENAME-TABLE-001`).

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                              | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-TABLE-IDENTITY-001 | Boot after a table is inserted mid-array in an id-less config (postgres)                                                                                               | ✅     |
| MIGRATION-TABLE-IDENTITY-002 | Boot after a table is inserted mid-array in an id-less config (sqlite)                                                                                                 | ✅     |
| MIGRATION-TABLE-IDENTITY-003 | Keep rows in their own table when the inserted table has a compatible column set (postgres)                                                                            | ✅     |
| MIGRATION-TABLE-IDENTITY-004 | Keep rows in their own table when the inserted table has a compatible column set (sqlite)                                                                              | ✅     |
| MIGRATION-TABLE-IDENTITY-005 | Preserve a foreign-key parent that an id shift would rename away (sqlite)                                                                                              | ✅     |
| MIGRATION-TABLE-IDENTITY-006 | Keep table identity when explicit ids are renumbered around a new table (postgres)                                                                                     | ✅     |
| MIGRATION-TABLE-IDENTITY-007 | Still rename a table when its id is stable and its old name is gone (postgres)                                                                                         | ✅     |
| MIGRATION-TABLE-IDENTITY-008 | Refuse an ambiguous name swap with a diagnostic naming both tables (postgres)                                                                                          | ✅     |
| MIGRATION-TABLE-IDENTITY-009 | Refuse to replace a populated table in an id-less config, naming the table whose rows would go (postgres)                                                              | ✅     |
| MIGRATION-TABLE-IDENTITY-010 | Do not move rows into a same-shaped table that replaces a populated one in an id-less config (sqlite)                                                                  | ✅     |
| MIGRATION-TABLE-IDENTITY-011 | Rename, under its id, a table whose many-to-many links are populated: the boot succeeds and the links follow into the link table named for the new name (both engines) | ✅     |
| MIGRATION-TABLE-IDENTITY-012 | Rename, under its id, the table a many-to-many links to: the boot succeeds and the links follow (both engines)                                                         | ✅     |
| MIGRATION-TABLE-IDENTITY-013 | Rename, under its id, a table linked to itself many-to-many: the boot succeeds and the links follow (both engines)                                                     | ✅     |
| MIGRATION-TABLE-IDENTITY-014 | Rename a populated table under its id in place on PostgreSQL: the table keeps its object id and its rows, renamed, not rebuilt and copied                              | ✅     |

### A rename carries the table's many-to-many links (MIGRATION-TABLE-IDENTITY-011, -012)

The links of a many-to-many live in a link table named from both tables'
database names, source first (`orders_clients`, with `order_id` and
`client_id`). Renaming either table under its explicit id renames the table but
`client_id`). Renaming either table under its explicit id carries the link table to the
name a fresh boot would give it (`report_requests_clients` when `orders` becomes
`report_requests`, `orders_accounts` when `clients` becomes `accounts`), with its
columns and rows.

### A rename is a rename (MIGRATION-TABLE-IDENTITY-013, -014)

- **A table linked to itself** has its link table follow the rename like any other (`-013`).
- **A plain rename is in place.** The previous table is found by its id, so the rename is an
  `ALTER TABLE … RENAME` on PostgreSQL — same object id, no copy (`-014`). SQLite may still
  rebuild where its `ALTER TABLE` cannot express the change.

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/table-identity-across-config-edits.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION`, `MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-2` (the id-less replacement), `MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-3` (the many-to-many rename)
- **Contract decision**: `docs/user-stories/decisions.md` — DEC-227, DEC-230
- **Rename detection**: `src/infrastructure/database/schema-migration/rename-detection.ts` (`detectTableRenames`)
- **Rename emission**: `src/infrastructure/database/schema-migration/table-operations.ts` (`renameTablesIfNeeded`)
- **Positional id assignment**: `src/domain/models/app/tables/table-transforms-service.ts` (`autoGenerateTableIds`)
- **Snapshot the diff reads**: `src/infrastructure/database/schema/migration-audit-trail.ts` (`createSchemaSnapshot`, `getPreviousSchema`) — stores the **decoded** `app.tables`, so auto-generated ids are what the next boot compares against
- **Destructive guard**: `src/infrastructure/database/schema-migration/migration-statements.ts` (`validateDestructiveOps`)
- **Field-level twin**: `detectFieldRenames` keys on field `id`, and field ids are auto-generated by the same positional mechanism — covered by `US-MIGRATIONS-SCHEMA-EVOLUTION-FIELD-IDENTITY` below

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-NAMES: Table Names Beyond SQL Identifiers

**As a** developer naming tables the way my business reads them (`Report Requests`, `client-accounts`),
**I want to** rename, link and view those tables exactly as I would a table called `orders`,
**so that** the name I choose never decides whether my app boots — or what a migration does to another table.

### Two names for one table

A table name may contain capitals, spaces and hyphens; the database table is
derived from it in lowercase with underscores (`APP-TABLES-NAME-003`), so
`Report Requests` and `report-requests` both live in `report_requests`.

The table-name pattern admits letters, digits, underscores, spaces and hyphens. The name comes from
the config, which only its author writes. An identifier reaches SQL only as a validated, quoted
identifier.

### The invariant

Every statement names a table by its **derived database name, quoted as an
identifier** — never by the config name, and never by splicing. The legal name
pattern stays as it is: a name that validates keeps validating.

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                 | Status |
| ------------------------ | ----------------------------------------------------------------------------------------- | ------ |
| MIGRATION-TABLE-NAME-001 | Rename a populated table to a hyphenated name under a stable id (postgres)                | ✅     |
| MIGRATION-TABLE-NAME-002 | Rename a populated hyphenated table back to a plain name under a stable id (sqlite)       | ✅     |
| MIGRATION-TABLE-NAME-003 | Rename a table whose old and new names both contain spaces (postgres)                     | ✅     |
| MIGRATION-TABLE-NAME-004 | Never let a legal table name turn a rename into a column drop on another table (postgres) | ✅     |
| MIGRATION-TABLE-NAME-005 | Never let a legal table name turn a rename into a column drop on another table (sqlite)   | ✅     |
| MIGRATION-TABLE-NAME-006 | Link a hyphenated table to a hyphenated parent with an enforced foreign key (postgres)    | ✅     |
| MIGRATION-TABLE-NAME-007 | Link a hyphenated table to a hyphenated parent (sqlite)                                   | ✅     |
| MIGRATION-TABLE-NAME-008 | Build a saved view on a hyphenated table (postgres)                                       | ✅     |
| MIGRATION-TABLE-NAME-009 | Build a saved view on a hyphenated table (sqlite)                                         | ✅     |
| MIGRATION-TABLE-NAME-010 | Compute lookups onto hyphenated, spaced and comment-ending tables (postgres)              | ✅     |
| MIGRATION-TABLE-NAME-011 | Compute lookups onto hyphenated, spaced and comment-ending tables (sqlite)                | ✅     |
| MIGRATION-TABLE-NAME-012 | Compute a rollup and a count onto a spaced table, on both engines                         | ✅     |

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/table-names-beyond-sql-identifiers.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-TABLE-NAMES-REGRESSION`
- **Contract decision**: `docs/user-stories/decisions.md` — DEC-227
- **Derived name**: `src/domain/kernel/sql/table-naming.ts` (`sanitizeTableName`); **quoting**: `src/domain/kernel/sql/sql-formatting.ts` (`quoteSqlIdentifier`)
- **Name pattern**: `src/domain/kernel/sql/database-identifier.ts` (`tableIdentifierSchema`)
- **The promise**: `US-TABLES-TABLE-DEFINITION-001` — `APP-TABLES-NAME-003`

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-FIELD-IDENTITY: Field Identity Across Config Edits

**As a** developer growing an existing table,
**I want to** add a new field anywhere in my `fields:` list,
**so that** I can order my columns the way the data reads, without the fields around the insertion point being mistaken for each other.

### What a field `id` decides

The field-level twin of `US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-IDENTITY`. `detectFieldRenames` pairs
the snapshot against the config by field `id`, scoped to the table of the same name, and emits
`ALTER TABLE <t> RENAME COLUMN <old> TO <new>`. Field `id` is optional, and `autoGenerateFieldIds`
assigns `maxId + 1, +2, …` in **array order**, so adding a field anywhere but the END of `fields:`
shifts every id after it, and that shift is not a rename.

Unlike the table case, this is resolved **inside** DDL generation, per table.

### The invariant

Within one table, a field whose name is still declared in the **current** config
has not been renamed, whatever its id says; and a name already present in the
snapshot cannot be a rename target, because a column still stands behind it.

Where that cannot decide — two fields **exchanging** names in one edit — Sovrium
**refuses** with a diagnostic naming the table and both fields rather than
guess.

### A computed field renamed between two boots (MIGRATION-FIELD-IDENTITY-009, -010)

A rollup has no stored column of its own to rename the way a stored field does: its value is derived from the linked rows. Renaming one in the config (same field `id`, new `name`) and booting again on the same database starts the app, and the rollup answers the same values under its new name.

### A table rebuilt in the same start (MIGRATION-FIELD-IDENTITY-011 to -027)

Some edits cannot be applied column by column: the start creates the table anew, copies its rows and swaps the two. The copy matches columns by **name**, so the renames of the same edit are applied first. Renaming a field a formula reads is the ordinary case, because the formula's text has to follow the new name.

**The rule: a start never drops a value it was not told to drop.** Before **any** rebuild, the start applies the renames, and refuses a removal of a field that holds values with the sentence and the `allowDestructive` way out any other removal has. An empty field still goes without asking. A stored field replaced by a worked-out one (a formula, a lookup, a rollup, a count) is a removal too, whether it keeps the name or takes another under the same id: its column cannot hold both. The refusal says what to do to keep the values. `--dry-run` names the rename a rebuild carries, and refuses what the start would refuse; a whole-file write from an AI tool meets the same answer, since it asks the same planner.

Where a start rebuilds a table:

- The `id` column's type disagrees with `primaryKey` (`needsTableRecreation`).
- A formula is written differently, changes result type, or, on PostgreSQL, reads a field whose type changed (`formulaColumnsNeedRebuild`).
- A date default an older version wrote differently, on SQLite (`resolvedDefaultFixes`).
- SQLite checks, unique rules or a drop it cannot run in place (`rebuildIfSqliteChecksStale`).
- A definition change no `ALTER` expresses (`needsDefinitionReconciliation`), when no column changes.
- A field is given another kind or other choices, and records hold values to convert or clear (`value-rewrites.ts`).
- The account key and account list of a `user` field an older version wrote, on SQLite (`user-foreign-key-reconciler.ts`, `user-list-column-reconciler.ts`), after the whole migration.

Every rebuild goes through the same two steps: a unit test reads the rebuild call sites from the source and fails on one that does not.

A formula written differently and the account key of a `user` field are repairs the engine makes by itself. One that would have to drop a value stands aside: the start goes on, the table stays as it was, and a warning names the table and the column. A start with nothing edited is never refused for them.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                    | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| MIGRATION-FIELD-IDENTITY-001 | Keep every declared field its own column when a field is inserted mid-list (postgres)                                                                        | ✅     |
| MIGRATION-FIELD-IDENTITY-002 | Keep every declared field its own column when a field is inserted mid-list (sqlite)                                                                          | ✅     |
| MIGRATION-FIELD-IDENTITY-003 | Keep every declared field its own column when a field is inserted at the head (sqlite)                                                                       | ✅     |
| MIGRATION-FIELD-IDENTITY-004 | Still add a field appended at the end of the list (postgres)                                                                                                 | ✅     |
| MIGRATION-FIELD-IDENTITY-005 | Keep field identity when explicit field ids are renumbered around a new field (postgres)                                                                     | ✅     |
| MIGRATION-FIELD-IDENTITY-006 | Still rename a field when its id is stable and its old name is gone (postgres)                                                                               | ✅     |
| MIGRATION-FIELD-IDENTITY-007 | Still rename a field when its id is stable and its old name is gone (sqlite)                                                                                 | ✅     |
| MIGRATION-FIELD-IDENTITY-008 | Refuse an ambiguous field name swap naming the table and both fields (postgres)                                                                              | ✅     |
| MIGRATION-FIELD-IDENTITY-009 | Boot and keep the values when a rollup field is renamed between two boots (postgres)                                                                         | ✅     |
| MIGRATION-FIELD-IDENTITY-010 | Boot and keep the values when a rollup field is renamed between two boots (sqlite)                                                                           | ✅     |
| MIGRATION-FIELD-IDENTITY-011 | Keep the values of a renamed field a formula reads, and work the formula out, when its text follows the new name (postgres)                                  | ✅     |
| MIGRATION-FIELD-IDENTITY-012 | Keep the values of a renamed field a formula reads, and work the formula out, when its text follows the new name (sqlite)                                    | ✅     |
| MIGRATION-FIELD-IDENTITY-013 | Keep the values of a renamed field when another formula of the table changes in the same edit (postgres)                                                     | ✅     |
| MIGRATION-FIELD-IDENTITY-014 | Keep the values of a renamed field when another formula of the table changes in the same edit (sqlite)                                                       | ✅     |
| MIGRATION-FIELD-IDENTITY-015 | Refuse removing a field that holds values beside a changed formula, naming table and field, changing nothing (postgres)                                      | ✅     |
| MIGRATION-FIELD-IDENTITY-016 | Refuse removing a field that holds values beside a changed formula, naming table and field, changing nothing (sqlite)                                        | ✅     |
| MIGRATION-FIELD-IDENTITY-017 | Keep the values of a renamed field when the primary key type changes in the same edit (postgres)                                                             | ✅     |
| MIGRATION-FIELD-IDENTITY-018 | Keep the values of a renamed field when the primary key type changes in the same edit (sqlite)                                                               | ✅     |
| MIGRATION-FIELD-IDENTITY-019 | Keep the values of a renamed field when a field a formula reads changes type in the same edit (postgres)                                                     | ✅     |
| MIGRATION-FIELD-IDENTITY-020 | Start and drop the field when `allowDestructive` allows a removal made beside a changed formula (postgres)                                                   | ✅     |
| MIGRATION-FIELD-IDENTITY-021 | Start and drop a field no record fills when it is removed beside a changed formula (sqlite)                                                                  | ✅     |
| MIGRATION-FIELD-IDENTITY-022 | Refuse replacing a field that holds values with a looked-up field of the same name, saying how to keep them (postgres)                                       | ✅     |
| MIGRATION-FIELD-IDENTITY-023 | Refuse replacing a field that holds values with a formula of the same name, saying how to keep them (sqlite)                                                 | ✅     |
| MIGRATION-FIELD-IDENTITY-024 | Refuse giving the id of a field that holds values to a formula of another name; once allowed, the formula holds what it works out (postgres)                 | ✅     |
| MIGRATION-FIELD-IDENTITY-025 | Refuse giving the id of a field that holds values to a formula of another name; once allowed, the formula holds what it works out (sqlite)                   | ✅     |
| MIGRATION-FIELD-IDENTITY-026 | Refuse renaming a table and one of its fields beside a changed formula, saying to rename the table first; done in that order, every value is kept (postgres) | ✅     |
| MIGRATION-FIELD-IDENTITY-027 | Let a stored field take the place of a formula without asking, under its name or another: it starts empty and keeps what is written in it (postgres)         | ✅     |
| MIGRATION-FIELD-IDENTITY-028 | Let a stored field take the place of a formula without asking, under its name or another: it starts empty and keeps what is written in it (sqlite)           | ✅     |
| MIGRATION-FIELD-IDENTITY-029 | Ask before a stored field takes the place of a formula whose column holds a value the formula does not work out, changing nothing (postgres)                 | ✅     |
| MIGRATION-FIELD-IDENTITY-030 | Ask before a stored field takes the place of a formula whose column holds a value the formula does not work out, changing nothing (sqlite)                   | ✅     |
| MIGRATION-FIELD-IDENTITY-031 | Ask before a stored field takes the place of a formula whose column was made by hand to compare texts another way, changing nothing (postgres)               | ✅     |
| MIGRATION-FIELD-IDENTITY-032 | Stop before a table is copied or a field removed when a PostgreSQL policy hides records from the app's own database user, changing nothing (postgres)        | ✅     |
| CLI-MIGRATE-052              | Name a stored field that takes a formula's place as starting empty, in `--dry-run` and `migrate`, with the way to keep the results; the plan exits 0 (both)  | ✅     |
| CLI-MIGRATE-053              | Name a stored field that takes the place of a lookup, or of a formula that reads one, as starting empty, in `--dry-run` and `migrate` (both)                 | ✅     |

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/field-identity-across-config-edits.spec.ts`; `CLI-MIGRATE-051` and `-052` in `specs/cli/migrate-command.spec.ts`; `CLI-MCP-WRITE-013` in `specs/cli/commands/mcp-config-write.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-FIELD-IDENTITY-REGRESSION`
- **Rename detection**: `src/infrastructure/database/schema-migration/rename-detection.ts` (`detectFieldRenames`)
- **Rename emission + refusal**: `src/infrastructure/database/schema-migration/migration-statements.ts` (`generateAlterTableStatements`)
- **Columns to add**: `src/infrastructure/database/schema-migration/column-detection.ts` (`findColumnsToAdd` subtracts the rename targets)
- **Positional id assignment**: `src/domain/models/app/tables/fields/index.ts` (`autoGenerateFieldIds`)

---

## US-MIGRATIONS-SCHEMA-EVOLUTION-ADD-RELATIONSHIP: Add Relationship Field FK Type

**As a** developer linking two tables that already exist,
**I want to** add a `relationship` field to a live table,
**so that** the new foreign key is built against the parent's actual primary key — including when
that parent is TEXT-keyed — instead of taking the app offline.

### How the new column is typed

A `relationship` field added to an existing table reaches the database through the incremental
`ALTER TABLE … ADD COLUMN` path, not the CREATE path. That path sizes the foreign-key column to the
referenced table's primary key, as the CREATE path does (`tablePrimaryKeyTypes`).

The parent gets a TEXT id two ways: an explicit `primaryKey: { type: 'text' }` (or `'uuid'`), or
implicitly by being named in `auth.scopeTables`, which is invisible in the author's config. The
full-recreate path is specified by `US-MIGRATIONS-SCOPE-TABLE-UPGRADE-IDEMPOTENCY` (DEC-076).

**Dialect note.** Postgres-only, by the same mechanism as its sibling: SQLite's dynamic typing
accepts an INTEGER column referencing a TEXT id. The rule is
the same on both dialects.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                     | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- | ------ |
| MIGRATION-EVOLUTION-ADD-RELATIONSHIP-001 | Adding a relationship field to a live table types the new column to match a TEXT-keyed parent | ✅     |
| MIGRATION-EVOLUTION-ADD-RELATIONSHIP-002 | Pre-existing rows survive the addition, and the new foreign key is usable and enforced        | ✅     |

### Implementation References

- **E2E Spec**: `specs/migrations/schema-evolution/add-relationship-field-fk-type.spec.ts`
- **Regression**: `MIGRATION-SCHEMA-EVOLUTION-ADD-RELATIONSHIP-REGRESSION`
- **Type map**: `src/infrastructure/database/schema-migration/migration-statements.ts` (`generateAlterTableStatements`)
- **The parameter that carries it**: `src/infrastructure/database/schema-migration/column-detection.ts` (`buildColumnStatements`)
- **INTEGER fallback**: `src/infrastructure/database/sql/sql-type-mappings.ts`
- **Implicit TEXT primary key for scope tables**: `src/infrastructure/database/schema/schema-initializer.ts` (`applySchemaDefaults`)
- **The recreate path**: `docs/user-stories/as-developer/migrations/scope-table-upgrade-idempotency.md`
- **Contract decision**: `docs/user-stories/decisions.md` — DEC-076

---

## Regression Tests

Each schema-evolution theme is covered by three @regression specs (split so
individual runs stay under the CI per-spec time budget). The parser intentionally
ignores `-N` suffixes, so these rows are reference-only.

| Spec ID                                                    | Workflow                                                                                                    | Status |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| `MIGRATION-SCHEMA-EVOLUTION-STRUCTURE-REGRESSION-1..3`     | Developer adds, removes, and renames fields and tables                                                      | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-1..3`    | Developer modifies field type/constraints/defaults/options/required                                         | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-1..3` | Developer manages field/table uniqueness, indexes, and views                                                | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-INDEXES-VIEWS-REGRESSION-4`    | Developer names an order book's views `all` and `order`, and the app boots on either engine                 | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-4`       | Developer edits a display-only field property (no DDL)                                                      | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-5`       | Developer changes a field type and a required flag on sqlite, where the engine rebuilds instead of altering | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-6`       | Developer changes a field type over populated rows and is refused, reverts, cleans the data, and succeeds   | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-PROPERTIES-REGRESSION-7`       | Developer exposes an existing attachment column through a form on PostgreSQL                                | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION`          | Developer changes a column on a populated, referenced table                                                 | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION-2`        | Developer adds CHECK constraints to a populated table that carries a lookup                                 | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-FK-SAFETY-REGRESSION-3`        | Developer adds a CHECK constraint to a table another links to many-to-many                                  | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION`     | Developer adds a table to an existing app without disturbing the tables around it                           | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-2`   | Developer replaces a table in an id-less config and no row changes table                                    | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-3`   | Developer renames tables joined by a many-to-many and every link follows                                    | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-TABLE-IDENTITY-REGRESSION-4`   | Developer renames tables — one linked to itself, one populated — and each stays the same table              | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-TABLE-NAMES-REGRESSION`        | Developer names tables the way the business reads them and keeps evolving the app                           | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-FIELD-IDENTITY-REGRESSION`     | Developer adds a field to an existing table without disturbing the fields around it                         | `[x]`  |
| `MIGRATION-SCHEMA-EVOLUTION-ADD-RELATIONSHIP-REGRESSION`   | Developer links two existing tables against a TEXT-keyed parent primary key                                 | `[x]`  |
| `MIGRATION-VIEW-BACKED-DATA-REGRESSION`                    | Developer evolves an app whose tables carry lookup fields and many-to-many links, and never loses a row     | `[x]`  |
| `MIGRATION-VIEW-BACKED-DATA-REGRESSION-2`                  | Developer upgrades the engine without touching the config and reads the lookups the app computes            | `[x]`  |
| `MIGRATION-VIEW-BACKED-DATA-REGRESSION-3`                  | Developer counts the tasks of a scoped table, then removes the count, and every insert keeps working        | `[x]`  |
| `MIGRATION-VIEW-BACKED-DATA-REGRESSION-4`                  | Developer keeps a grouped register view while the tables under it change                                    | `[x]`  |
| `MIGRATION-VIEW-BACKED-DATA-REGRESSION-5`                  | Developer keeps a view over a plain table while its columns change                                          | `[x]`  |
| `MIGRATION-VIEW-BACKED-DATA-REGRESSION-6`                  | Developer adds a lookup and a formula to a populated table in one config edit                               | `[x]`  |

---

## Coverage Summary

| User Story                                      | Title                                      | Spec Count              | Status   |
| ----------------------------------------------- | ------------------------------------------ | ----------------------- | -------- |
| US-MIGRATIONS-SCHEMA-EVOLUTION-STRUCTURE        | Field and Table Structure Changes          | 26 + 3 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-PROPERTIES       | Field Property Modifications               | 28 + 6 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-TYPE-PREFLIGHT   | Field Type Changes Over Populated Rows     | 10 + 1 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-INDEXES-VIEWS    | Index and View Migrations                  | 22 + 4 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-VIEW-BACKED-DATA | View-Backed Table Data Preservation        | 21 + 1 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-FK-SAFETY        | Table Recreation Inside Foreign Key Graphs | 9 + 3 regr              | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-IDENTITY   | Table Identity Across Config Edits         | 14 + 4 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-TABLE-NAMES      | Table Names Beyond SQL Identifiers         | 12 + 1 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-FIELD-IDENTITY   | Field Identity Across Config Edits         | 34 + 1 regr             | Complete |
| US-MIGRATIONS-SCHEMA-EVOLUTION-ADD-RELATIONSHIP | Add Relationship Field FK Type             | 2 + 1 regr              | Complete |
| **Total**                                       |                                            | **178 + 25 regression** |          |
