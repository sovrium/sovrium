# Previewing a Migration

> See what `sovrium migrate` would change with `--dry-run`, and whether a database is safe to upgrade with `--check`, writing nothing.

Use when the person asks: "what will the update change in my database?", "is it safe to upgrade?", "will I lose data if I deploy this?", "check the database before the release".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium migrate app.yaml --dry-run
  ⚠ Dry run — nothing was written.

  would apply 14 pending migration(s)
    0000_mute_cassandra_nova

  would create table notes
    CREATE TABLE IF NOT EXISTS notes (…)

  Re-run without --dry-run to apply this plan.
$ sovrium migrate app.yaml --check
```

`--dry-run` names every pending migration and every statement against your tables, and exits `0` unless the plan would be refused. `--check` exits `0` safe, `1` unsafe. Both write nothing and cannot be combined.

## Plan lines

- A table with lookup, rollup or count fields is stored as `<name>_base` behind a `<name>` view, so a new column reads `would alter table <name>_base (N statement(s))`.
- `would rebuild view <name>`: for every table with computed fields, whenever your tables changed or the engine writes the view differently. No rows change.
- `would rename table <name> to <name>_base (rows kept)`, or the reverse: adding a table's first computed field, or removing its last.
- `would rename field <old> to <new> in table <name> (values kept)`: a field renamed in an edit that also rebuilds its table, such as one changing a formula.
- A rebuild labelled unsimulated: on SQLite, removing a `user`, `relationship`, unique or indexed field rebuilds the table, keeping its rows. Hand-made indexes and triggers come back, except those naming the removed column: `not recreated: index <name>, which names the removed column <column>` (or `trigger <name>`). PostgreSQL drops the column in place.
- `Table '<name>' needs a correction that would delete its column …`: the start leaves that table as it is and goes on, and the exit stays `0`. Until then the correction is not made. The line says how to let it run.
- `Table '<name>' keeps its column …`: a column no field stores holds values, so it stays, and the rest of the plan runs. Set `allowDestructive: true` on the table to delete it, or declare a stored field of that name to use its values.
- `… is no longer worked out, so it starts empty`, or `… takes the place of …, which was worked out, and starts empty`, after the table and the field: a stored field in the place of a computed one, on a table that holds records. The exit stays `0`. To keep what was shown, leave the computed field and give the new one another name and another `id`.
- `would recompute the formulas of table <name> (rows and their modification times kept)` after an upgrade.

## A field gaining `unique: true`

- The plan creates `CREATE UNIQUE INDEX <table>_<field>_key ON <table> (<field>) WHERE deleted_at IS NULL`, on both engines. Trashed records do not count.
- When two fields would get the same name (`team_member` with `email`, `team` with `member_email`), the index is `<table>__<field>_key`.
- Duplicates among live records refuse the plan with exit 1, naming the table, field and values. Remove the duplicates first.

## Pre-flight with `--check`

It reports the engine, the migration folder and the journal position, then a verdict. A current database reads `No pending migrations. This database is at the current schema.` Pending config changes are listed and read `Safe to migrate.` Both exit 0. A clean report means no known blocker was found, not that the migration will succeed.

It exits 1 when the upgrade would abort or not start. Each case names what stops it; nothing is repaired for you:

- a PostgreSQL older than 15, with the version found: nothing else is checked, upgrade the database first;
- duplicate account identities that a later uniqueness constraint cannot both keep: choose which survives;
- duplicate OAuth client ids;
- a rewritten released migration: a stored checksum that no longer matches the shipped file;
- a table that would be dropped with its rows, with its row count;
- a field type change a stored value cannot survive, naming the table, the field and each row (`1 row in disks.used_bytes cannot become integer`): clean those rows or revert the field type.

## Prove it live

After `sovrium migrate app.yaml`, `--check` reads `No pending migrations. This database is at the current schema.`
