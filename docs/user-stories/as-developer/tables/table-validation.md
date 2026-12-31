# Table Validation

> **Feature Area**: Tables — Configuration & Row-Level Validation
> **Schema**: `src/domain/models/app/tables/index.ts`

---

## US-TABLES-TABLE-VALIDATION: Table Validation

**As a** developer,
**I want to** receive clear validation errors for invalid table configuration and have database constraints enforced at runtime,
**so that** I can fix configuration issues quickly and trust data integrity.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-011                           | Unique constraint rejects duplicate values                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-012                           | NOT NULL constraint rejects NULL values                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-013                           | CHECK constraint rejects values outside range                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-023                           | PRIMARY KEY constraint spans multiple columns                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-028                           | Table name with invalid characters is rejected                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-029                           | Table name exceeding maximum length is rejected                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-030                           | Empty table name is rejected                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-TABLES-031                           | Duplicate table IDs within schema are rejected                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-032                           | Duplicate table names within schema are rejected                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-033                           | Duplicate field IDs within same table are rejected                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-TABLES-034                           | Duplicate field names within same table are rejected                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-035                           | Field name with invalid format is rejected                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-036                           | Field name exceeding maximum length is rejected                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-037                           | Invalid field type is rejected                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-038                           | Integer field with min greater than max is rejected                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-039                           | Decimal field with min greater than max is rejected                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-040                           | Single-select field without options is rejected                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-041                           | Multi-select field without options is rejected                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-042                           | Decimal field with invalid precision is rejected                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-TABLES-043                           | Table name starting with number is rejected                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-044                           | Table with reserved SQL keyword as name is rejected                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-TABLE-VALIDATION-REGRESSION   | Full table validation workflow exercises every criterion                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-045                           | A table name separates its words with a plain space only: a newline, a tab, a carriage return, a non-breaking space or a trailing newline is refused with a message saying so, and a plain space still validates                                                                                                                                                            | ✅     |
| APP-TABLES-046                           | A top-level `unique` entry naming a field the table does not declare is refused by `sovrium validate` with a message naming the entry and the field; the same entry naming declared fields validates                                                                                                                                                                        | ✅     |
| APP-TABLES-047                           | Two table names that derive the same database table (`Open Deals`, `open_deals`, `open-deals`) are refused by `sovrium validate` with a message naming both and the shared table; names deriving different tables validate                                                                                                                                                  | ✅     |
| APP-TABLES-TABLE-VALIDATION-REGRESSION-2 | A table name separates its words with plain spaces only, and a unique constraint names declared fields                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-048                           | A table whose name derives a table name the engine serves itself (`User Access` or `user_access` → `user_access`, `Design System Specimens` → `design_system_specimens`) is refused by `sovrium validate`, naming the table and the reserved name; `User Accounts` validates                                                                                                | ✅     |
| APP-TABLES-049                           | A many-to-many link table whose name another link table (`project` + `task_owners` and `project_task` + `owners` both give `project_task_owners`) or a declared table (`orders` + `clients` beside a table `orders_clients`) also derives is refused by `sovrium validate`, naming each table and the shared name                                                           | ✅     |
| APP-TABLES-054                           | A table, a many-to-many link table or a view stored under a name the engine keeps (an index name such as `account_userid_idx`, the `sqlite_` prefix, or an index of the webhook delivery log) is refused by `sovrium validate` and at start on every engine, naming it, saying the name is reserved for the engine and asking for it to be renamed; renamed, the app starts | ✅     |
| APP-TABLES-TABLE-VALIDATION-REGRESSION-3 | A table or a link table that would take a name already in use is refused                                                                                                                                                                                                                                                                                                    | [ ]    |
| APP-TABLES-056                           | A field named after a column the database keeps for its rows (`rowid`, `oid` on SQLite, `ctid`, `xmin`, `xmax`, `cmin`, `cmax`, `tableoid` on PostgreSQL) is refused by `sovrium validate`, naming it and that engine and asking for another name; `row_id` validates                                                                                                       | ✅     |
| APP-TABLES-057                           | A unique rule whose index `name` another table's rule also takes, or that names an engine index (`account_userid_idx`), is refused by `sovrium validate` and at start, naming the rule and who already holds the name and asking for a name of its own; names of their own validate and start                                                                               | ✅     |
| APP-TABLES-058                           | A field named `created_at`, `updated_at` or `deleted_at` whose type is not the engine date of that name still validates, with a warning naming the table and the field, the engine type to declare instead, and the release that refuses it, 0.54.0                                                                                                                         | ✅     |
| APP-TABLES-059                           | A form question, an appointment end or date dependencies that write one of the record's own dates are refused, each by a sentence naming where it is, the field and the table, saying the value is never written and to write a date field of the author's own; writing such a field, the config validates                                                                  | ✅     |

### A table never takes a name the engine keeps its own data under (APP-TABLES-054)

The engine keeps its own data in tables that share the database with the app's
tables. On PostgreSQL every engine table, and the indexes over it, lives in the
`auth` or `system` schema. On SQLite, which has no schemas, the same tables are
named `auth_*` and `system_*`, and every engine index shares one namespace with
the app's tables, case-insensitively. Table names starting with `auth_` or
`system_` are already refused. The audit trail is one of these tables
(`system.audit_log`, `system_audit_log`), so `audit_log` is an ordinary app
table name.

A name that only SQLite holds (an index over an engine table, or the `sqlite_`
prefix SQLite keeps for itself) cannot start on SQLite but starts on
PostgreSQL. A configuration means the same thing on both engines, so it is
refused on both, by `sovrium validate` and at start (APP-TABLES-054). The rule
and the derivation of the reserved names are DEC-1647.

### A unique rule's index name is its own (APP-TABLES-057)

A unique rule given a `name` becomes a database index under that name. Index
names are not per table: SQLite keeps every index of the database in one
namespace, letter case ignored, and PostgreSQL keeps all of the app's indexes in
its `public` schema. Two rules under one name would therefore share one index,
and only the first table would refuse duplicates.

Such a name is refused by `sovrium validate` and at start, naming the rule and
who holds the name (DEC-1702). The indexes the engine names itself
(`idx_<table>_…`, `uq_<table>_…`, `<table>_<field>_key`, `sovrium_…`) never take
one of the engine's own index names: where a derived name would, the engine
derives another one, with no warning, since the author named nothing.

### A table name separates its words with a plain space (APP-TABLES-045)

A table name may hold spaces (`Open Deals`); the database table is derived from
it with underscores. A plain space is the only whitespace it accepts. A newline,
a tab, a carriage return and a non-breaking space are refused, since a name
holding one would break every log line that prints it, with a message that says a
plain space is what separates words and that does not itself print the name
across two lines.

### A unique constraint names fields the table declares (APP-TABLES-046)

A top-level `unique` entry lists the fields whose combination must be unique; at
boot it becomes a field's `unique: true` or a unique index. An entry naming a
field the table does not declare is refused by `sovrium validate`, with a message
naming the entry by its position and the missing field, as a composite
`foreignKeys` entry is.

### Two table names never share one database table (APP-TABLES-047)

A table is stored under the name derived from its config name: lowercase, with
every other character an underscore. `Open Deals`, `open_deals` and `open-deals`
are therefore three names for one table. Two table names
that derive the same database table are refused by `sovrium validate`, with
a message naming both and the table they would share.

### Every name check reads the derived name, link tables included (APP-TABLES-048, -049)

APP-TABLES-047 compares the names tables are stored under. Two more checks read
the same derived name:

- **The names the engine serves itself.** `user_access` (the scope grants) and
  `design_system_specimens` (the design catalogue's rows) have their own
  routes, which answer ahead of a table of the same name. `User Access`,
  `user_access` and `Design System Specimens` are each refused, naming the table
  and the reserved name.
- **Link tables.** A many-to-many stores its links in a table named from both
  tables, source first. `project` + `task_owners` and `project_task` + `owners`
  both give `project_task_owners`, and `orders` + `clients` gives the name of a
  declared `orders_clients`. Each is refused, naming each table and the shared
  name.

### A field never takes a column the database keeps for itself (APP-TABLES-056)

Each database keeps a few column names for its own bookkeeping of rows. SQLite
reads `rowid`, `oid` and `_rowid_` as the row's built-in id, in any case;
PostgreSQL gives every table the system columns `ctid`, `xmin`, `xmax`, `cmin`,
`cmax` and `tableoid`. The name pattern already
refuses `_rowid_`; each of the eight
others would fail later:

- **PostgreSQL** refuses the six names when the table is created or the field
  is added (`column name "ctid" conflicts with a system column name`), so the
  app does not boot.
- **SQLite**
  creates a table holding a `rowid` or `oid` column, but refuses to add one to
  an existing table (`cannot add rowid alias: rowid`) or to rename a column to
  or from one. A field added under that name to a table that already exists
  therefore stops the boot on the next migration.

A config runs on either engine, so all eight names are refused on both, with a
message naming the field name, the engine that keeps it, and asking for another
name. A name that only contains one (`row_id`, `oid_number`) is untouched, and a
table may still be called `rowid` or `oid`: only a column takes the row id's name.

### A field named after one of the engine's own dates (APP-TABLES-058)

Every table keeps three dates of its own in columns named `created_at`,
`updated_at` and `deleted_at`. A field declared under one of these names with
the engine type (`created-at`, `updated-at`, `deleted-at`) is that date, and is
fine. Declared with another type (`datetime`, `date`), it is the same column as
the engine's date, so it cannot hold a date of the author's own: a
caller's write to it is refused
(APP-TABLES-FIELD-TYPES-UPDATED-AT-007 to -009 make it the engine's date again).

Such a field is deprecated before it is refused: `sovrium validate`, `start` and
`build` warn about it, naming the table and the field, saying to declare it with
the engine type or give it another name, and naming the release that refuses it,
0.54.0 (DEC-1800, DEC-2092, DEC-2229).

Writing one of these dates is a different matter. A form question, an
appointment's start or end, or date dependencies bound to one never stores a
value, whatever type the field declares, so the binding is refused
(APP-TABLES-059): bind it to a date field of the table's own.

### Implementation References

- **Schema**: `src/domain/models/app/tables/index.ts`
- **Spec File**: `specs/tables/table-validation.spec.ts`
- **Name pattern**: `src/domain/kernel/sql/database-identifier.ts` (`tableIdentifierSchema`)
- **Unique entries**: `src/domain/models/app/tables/table-unique-validation.ts`
- **Derived names**: `src/domain/models/app/tables/table-derived-name-validation.ts`
- **Contract decision**: `docs/user-stories/decisions.md` — DEC-230, DEC-1649 (names a database keeps for its rows)
- **Field name pattern**: `src/domain/kernel/sql/database-identifier.ts` (`columnIdentifierSchema`)

---

## Coverage Summary

| User Story                 | Title            | Spec Count | Status   |
| -------------------------- | ---------------- | ---------- | -------- |
| US-TABLES-TABLE-VALIDATION | Table Validation | 22         | Complete |
| **Total**                  |                  | **22**     |          |
