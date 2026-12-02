# Migrating a Database

> Bring a database's schema forward without booting the app, with `--dry-run` to preview and `--check` as a pre-flight.

`sovrium migrate` brings the schema forward and exits, with no server and no port. Run it as a release phase, or reach a database whose deploy will not boot.

```text
Usage: sovrium migrate [config] [options]
```

```bash
sovrium migrate app.yaml && sovrium start app.yaml
```

It needs only `DATABASE_URL` for PostgreSQL, or nothing for the embedded SQLite. The config is found as `start` finds it.

## Three modes

- **`sovrium migrate [config]`**: bring this database forward. Exit `0` applied, `1` failed.
- **`sovrium migrate --dry-run`**: what _would_ change? Exit `0` unless the plan would be refused.
- **`sovrium migrate --check`**: is this database safe to upgrade? Exit `0` safe, `1` unsafe.

`--dry-run` and `--check` write nothing and cannot be combined.

## What it migrates

1. **The shipped migrations** for authentication, system and internal tables, tracked by the journal in your database. They always run first.
2. **The config tables**: your own tables, views and indexes, tracked by a checksum of their definitions. Lookup, rollup and count views are also rebuilt when the engine would now write them differently.

## Applying

```bash
sovrium migrate app.yaml
```

```text
  Dialect: sqlite
  Migrations: /srv/app/drizzle/sqlite

  ✓ Applied 14 pending migrations. The journal is at 14 of 14.
    0000_mute_cassandra_nova
    …
    0013_jazzy_karma

  ✓ Config tables reconciled: notes.
```

From the compiled binary, the second line reads `Migrations: embedded in this binary`. On a current database it applies nothing and exits 0, so every deploy can call it.

:::details What else a migration repairs or warns about

- **PostgreSQL without the `TEMP` privilege** cannot compare views, so every start runs the full migration and logs a warning.
- **On SQLite, a table whose stored CHECK rules** (select options, length or range limits) differ from its definition is rebuilt with its rows.
- **After an upgrade that computes formulas differently**, each stored formula is recomputed once. No automation runs and modification times stay.

:::

## Previewing with `--dry-run`

```text
  ⚠ Dry run — nothing was written.

  would apply 14 pending migration(s)
    0000_mute_cassandra_nova
    …

  would create table notes
    CREATE TABLE IF NOT EXISTS notes (…)

  Re-run without --dry-run to apply this plan.
```

It names every pending migration and every statement against your tables. A table with lookup, rollup or count fields is stored as `<name>_base` behind a `<name>` view, so a new column reads `would alter table <name>_base (N statement(s))`.

:::details Plan lines you may meet

- **`would rebuild view <name>`**: for every table with computed fields, whenever your tables changed or the engine writes the view differently. No rows change.
- **`would rename table <name> to <name>_base (rows kept)`**, or the reverse: adding a table's first computed field, or removing its last.
- **A rebuild labelled unsimulated**: on SQLite, removing a `user`, `relationship`, unique or indexed field rebuilds the table, keeping its rows. Hand-made indexes and triggers come back, except those naming the removed column: `not recreated: index <name>, which names the removed column <column>` (or `trigger <name>`). PostgreSQL drops the column in place.
- **A field gaining `unique: true`**: `ADD CONSTRAINT <table>_<field>_key UNIQUE (<field>)` on PostgreSQL, `rebuild table <table> to enforce UNIQUE (<field>)` on SQLite. Existing duplicates refuse the plan with exit 1, naming the table, field and values. Remove the duplicates first.
- **`would recompute the formulas of table <name> (rows and their modification times kept)`** after an upgrade.

:::

## Pre-flight with `--check`

```bash
sovrium migrate app.yaml --check
```

It reports the engine, the migration folder and the journal position, then a verdict. A current database reads `No pending migrations. This database is at the current schema.` Pending config changes are listed and read `Safe to migrate.` Both exit 0. A clean report means no known blocker was found, not that the migration will succeed.

:::details When `--check` exits 1

The upgrade would abort or not start. Each case names the rows; nothing is repaired for you.

- **Duplicate account identities** that a later uniqueness constraint cannot both keep. Choose which survives.
- **Duplicate OAuth client ids.**
- **A rewritten released migration**: a stored checksum that no longer matches the shipped file.
- **A table that would be dropped with its rows**, with its row count.

:::

## Destructive changes

A table your config no longer declares but which still holds rows is never dropped on its own. `--dry-run` prints `would drop table archived_campaigns (3 rows)` and exits 1, `--check` exits 1, and `migrate` and `start` refuse, naming the command to run. To consent once, read the plan, then:

```bash
sovrium migrate app.yaml --allow-destructive
```

It applies only the drops the plan named. The dropped tables' records are removed for good. Their history entries stay, naming who changed what and when, without the values they held. Their shares, access grants, comments and notifications are deleted.

A signing request on a dropped table with no retention date yet, still open or captured on a record, is let go at the next retention pass, even one sent before the table was renamed. One whose flow set a retention keeps it.

An empty removed table is dropped without asking. The `<name>_base` tables and many-to-many junction tables belong to your config and are never dropped as leftovers. A table's `allowDestructive: true` is a different consent: it lets a migration drop a column of a table that still exists.

**Renaming a table**: keep its `id` and change its `name`. The rows move, with its `<name>_base` and its many-to-many link tables. The plan says `would rename table <old> to <new> (rows kept)`. The records' history, shares, access grants, comments and links move with them.

A signing request keeps the table name it was sent under, since it is part of its evidence, and is read as the renamed table: it can still be signed, it stays in the list, and it still goes with its record.

Without a written `id`, a new name reads as a drop plus an add, and a populated old table is refused with the `id` to declare (`declare it with id: 3`). Add the `id` rather than `--allow-destructive`, which deletes the rows.

## Encrypting write-only fields

Values stored before a write-only `long-text` field declared `encrypted` stay plain text. Declare `encrypted: migrating`, migrate, then:

```bash
sovrium migrate app.yaml --encrypt-fields
```

It encrypts every non-empty plain value in batches and prints counts per field, never values. A second run rewrites nothing. When it reports nothing left, set `encrypted: true`, which refuses plain values. To stop encrypting, remove `encrypted`, then run `sovrium migrate app.yaml --decrypt-fields`.

:::details When an encryption pass stops

- **A value that looks encrypted but cannot be read**, written under another key or altered. The run stops, naming the table, field and record. Check `SOVRIUM_ENCRYPTION_KEY`, then run again.
- **No key in reach**, neither `SOVRIUM_ENCRYPTION_KEY` nor a key file. Run it with the server's key.
- **Combined with `--dry-run` or `--check`.** Neither flag migrates the schema, and starting the app never runs either pass.

:::

## What it does not do

- **It does not roll back.** Migrations only go forward; restore a backup to recover.
- **It writes no data**, except what `--encrypt-fields` and `--decrypt-fields` rewrite, and skips boot's other work.
- **It does not replace the boot**: `sovrium start` still migrates on its own.
