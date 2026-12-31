# Unique Field Property

> **Feature Area**: Tables - Field Types - Common Properties
> **Schema**: `src/domain/models/app/tables/`

---

## US-TABLES-FIELD-TYPES-COMMON-UNIQUE: Unique Field Property

**As a** developer,
**I want to** enforce unique values,
**so that** I can prevent duplicate data.

### Configuration

```yaml
tables:
  - id: 1
    name: users
    fields:
      - id: 1
        name: email
        type: email
        unique: true
      - id: 2
        name: username
        type: text
        unique: true
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                               | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-FIELD-UNIQUE-001          | Prevents duplicate values when a field has `unique: true`                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-FIELD-UNIQUE-002          | Allows duplicate values when a field has `unique: false` (the default)                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-UNIQUE-003          | Fails migration when adding a UNIQUE constraint to a column with existing duplicates                                                                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-UNIQUE-004          | A unique field gets a unique index named `{table}_{field}_key`, covering the records that are not in the trash, which also serves lookups on the field                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-UNIQUE-005          | Allows multiple NULLs when a unique field allows NULL values (SQL standard), still rejecting duplicate non-NULL values                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-UNIQUE-006          | Turning `unique` on for a field of an existing table enforces it on both engines, even when the same edit adds a field to that table                                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-UNIQUE-007          | Turning `unique` on over duplicate values refuses the migration, naming the table, the field and a duplicated value, and changes nothing                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-UNIQUE-008          | Turning `unique` off drops the constraint on both engines, even when the same edit adds a field to that table                                                                                                                                                                           | ✅     |
| APP-TABLES-FIELD-UNIQUE-009          | A primary-key field also declared `unique: true` boots again with the same config without the table being rebuilt, on both engines, and stays unique                                                                                                                                    | ✅     |
| APP-TABLES-FIELD-UNIQUE-010          | A value held only by a record in the trash can be used again: a subscriber removed from a list subscribes again with the same address, the trash keeps her old record, and a second live record with that address is still refused, on both engines                                     | ✅     |
| APP-TABLES-FIELD-UNIQUE-011          | Turning `unique` on is accepted when the only duplicates of a value sit in the trash, the trashed record is kept, and a live duplicate is refused afterwards, on both engines                                                                                                           | ✅     |
| APP-TABLES-FIELD-UNIQUE-012          | A database whose unique field was created by 0.37 or earlier, under a table-level constraint, is converted on the first boot of the new version even when the config did not change: the constraint becomes the index over live records, every row is kept with its id, on both engines | ✅     |
| APP-TABLES-FIELD-UNIQUE-013          | After that conversion, the next boot with the same config changes nothing: neither the table nor its index is recreated, on both engines                                                                                                                                                | ✅     |
| APP-TABLES-FIELD-UNIQUE-014          | Two unique fields of two tables whose table and field names spell the same text (`team_member` + `email`, `team` + `member_email`) are each held by a unique index of their own, and each refuses a duplicate, on both engines                                                          | ✅     |
| APP-TABLES-FIELD-UNIQUE-015          | A database an earlier version left with that shared index name on one of the two tables starts, and ends with both fields refusing a duplicate, on both engines                                                                                                                         | ✅     |
| APP-TABLES-FIELD-UNIQUE-REGRESSION   | User can complete full unique workflow                                                                                                                                                                                                                                                  | ✅     |
| APP-TABLES-FIELD-UNIQUE-REGRESSION-2 | A unique field ignores the trash, and an existing database converts to it once                                                                                                                                                                                                          | ✅     |

### Uniqueness covers live records only (APP-TABLES-FIELD-UNIQUE-010 to -013)

The contract (DEC-525 for storage and conversion, DEC-526 for restore and upsert):

- **A record in the trash no longer holds its value.** A `unique: true` field refuses a
  second LIVE record with the same non-NULL value; a value held only by trashed records
  can be used again.
- **The rule lives in the database, on both engines,** as a partial unique index
  `{table}_{field}_key` over the records whose deletion time is empty. The name is the
  one the constraint had, so a conflict, a dry-run line and a catalog read still name it.
- **Turning `unique` on counts live records only.** Duplicates that sit in the trash do
  not refuse the migration; duplicates among live records still do (`-007`).
- **An existing database converts once.** The first boot of the new version replaces the
  table-level constraint with the index even when the config did not change, keeps every
  row with its id, and the boot after that changes nothing.
- **Restoring cannot create a duplicate.** A restore, alone or in a batch, that would give
  a live record a value another live record holds answers `409` naming the field
  (`API-TABLES-RECORDS-RESTORE-010`, `API-TABLES-RECORDS-BATCH-RESTORE-012`).
- **An upsert matches live records only.** A record whose merge value only a trashed
  record holds is created (`API-TABLES-RECORDS-BATCH-UPSERT-015`).

A multi-field top-level `unique` follows the same rule: its index covers live records
only, and an existing one without that condition is rebuilt once on boot. A `unique`
entry with a `where` holds among the live records meeting it. A unique key that a
`foreignKeys` entry points at, single-field or composite, keeps a table-level `UNIQUE`
and still counts deleted records, because neither engine accepts a foreign key whose
target is a partial index.

### Two unique fields that spell the same name (APP-TABLES-FIELD-UNIQUE-014, -015)

A unique field is held by a unique index over live records named `<table>_<field>_key`. An index name is shared by the whole database on SQLite and by the whole schema on PostgreSQL, not kept per table, so `team_member` + `email` and `team` + `member_email` would derive the same name. A unique field's index therefore takes a name no other table's unique field can derive, and a database an earlier version left with the shared name on one table is repaired at its next start, with nothing to change in the config.

### Uniqueness on a table that already exists (APP-TABLES-FIELD-UNIQUE-006 to -008)

The contract (DEC-502; the added-field half is `MIGRATION-ALTER-ADD-007`/`-008` in
`docs/user-stories/as-developer/migrations/schema-evolution.md`, the plan half `CLI-MIGRATE-027`/`-028`
in `docs/user-stories/as-developer/cli/migrate-command.md`):

- **Uniqueness follows the config on both engines.** After a migration, a field declared
  `unique: true` refuses a second non-NULL value, and a field declared without it
  accepts one, whatever else the same edit changed. Several NULLs stay allowed.
- **Duplicates refuse before anything is written.** When the existing rows of a field
  that is becoming unique hold the same non-NULL value more than once, the migration is
  refused, and the message names the table, the field and at least one duplicated value,
  so the operator knows which rows to clean without opening the database. A value that
  is not duplicated is never named. The whole migration is one transaction, so no other
  part of the same edit is applied: a field added to another table in the same edit is
  not added. Reverting the config boots cleanly.
- **The plan says so.** `sovrium migrate --dry-run` names the unique constraint or index
  each field would gain, reports the duplicate refusal with exit 1, and names neither
  once the change is applied.

**Mechanism.** On SQLite the live catalog is compared with the config at boot and the table is brought
in line, so a database an earlier version left without the constraint is repaired on its first boot
after the upgrade. The duplicate pre-flight is one `GROUP BY … HAVING COUNT(*) > 1` probe per field
that is becoming unique, run by the apply path before any DDL and by the dry run as a refusal.

An upgrade can therefore refuse to boot a SQLite database whose column is declared
unique, was never enforced, and now holds duplicates. That is the intended outcome: the
refusal names the rows, and `sovrium migrate --dry-run` shows it before the deploy.

**A primary key that is also declared unique (APP-TABLES-FIELD-UNIQUE-009).** SQLite folds
`UNIQUE (code)` on a single-field primary key into the key's own index, so the catalog
lists that index with origin `pk`, never `u`. The drift check counts the
primary-key index for a field the config declares unique, so the same config boots again without
rebuilding the table. The spec boots the same config twice and asserts the table kept its physical
identity (SQLite root page and stored DDL, PostgreSQL oid and constraint names).

### Implementation References
