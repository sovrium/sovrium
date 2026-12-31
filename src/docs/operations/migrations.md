# Schema Migrations

> Edit the config and restart: Sovrium compares it with the database, applies the difference in one transaction, validates checksums and records a migration history. Nobody writes migration files.

Use when the person asks: "add a phone number to my clients without losing data", "rename a field and keep its values", "the server won't start after my change", "undo yesterday's deploy".

## Operation

`add_field` adds one detail (`{ entity: Clients, name: Phone, kind: phone }`) and `add_entities` adds a kind of thing; the next start migrates the database. A rename or a removal has no operation yet: edit the config below.

## Config

```yaml
tables:
  - id: 1
    name: clients # keep the id, change the name: a rename, data kept
    fields:
      - { id: 1, name: email, type: email }
      - { id: 2, name: phone, type: single-line-text } # new: the column is added
```

## Constraints

- Tracked: adding, removing and renaming fields and tables; a field's type, constraints, `default`, options and `required`; adding and dropping indexes; creating and updating table views. The Tables articles **Indexes & Constraints** (`tables/table-indexes-constraints`) and **Validation** (`tables/table-validation`) list the properties.
- To rename a field or a table without losing data, keep its `id` and change its `name`. The formulas that read a renamed field may change in the same edit, and so may its choices or its type: the values that fit are kept.
- A field's `type` may change, on SQLite and PostgreSQL alike, and the values that fit are kept. With `allowDestructive: true` on the table, a value the new type cannot hold is cleared, and one it can hold only in part becomes the nearest it can hold: a `decimal`, `currency` or `percentage` with a fraction as `integer`, `rating`, `progress` or `duration`; a `datetime` as `time`; a `datetime`, or a text or a choice that holds a moment, as `date`, unless its hour is midnight UTC; a text or a choice with a fraction of a second finer than a millisecond, as `time` or `datetime`. A lower `precision` is not asked about: PostgreSQL rounds the values, SQLite keeps them.
- Without that flag, both databases stop the start and name the values, those of trashed records included, when the new type can hold one only in part, when a number or a checkbox cannot read one written as text, a choice, a day or an hour, or when one is not among the choices of a `single-select` or `status`. In the other cases, when a text, a choice, a number, a checkbox, a day or an hour becomes a `checkbox`, a `multi-select`, a `date`, a `datetime` or a `time`, PostgreSQL stops the start too, while SQLite starts and leaves the value as it was typed: `soon` as a `date`, `2.5` as a `checkbox`.
- A stored field and a computed one (formula, lookup, rollup, count) never turn into each other: putting one in the other's place, under the same name or the same `id`, removes the first and adds the second. A stored field that holds values needs `allowDestructive: true` on the table; to keep them, leave it and give the new field another name and another `id`.
- A stored field that takes the place of a computed one starts empty. On a table that holds records, the start, `sovrium migrate` and `--dry-run` each say so in one line, with the way to keep what was shown. When the table already holds a column of the new field's name with values in it, the field shows them and nothing is said.
- A formula over the record's own fields gives way without a question while its column holds only what the formula works out. The table needs `allowDestructive: true` when a record, trashed ones included, holds another value, such as a result from an earlier day; on PostgreSQL, also when the type or the collation of the column was changed by hand. To keep the results, add the stored field beside the formula with a name and an `id` of its own, copy the results into it, then remove the formula with `allowDestructive: true`.
- To rename a table and one of its fields, start the app between the two, the table first.
- A correction the engine makes by itself never deletes a value. When a column no field stores holds one, the table stays as it is, the correction is not made, and a warning at each start names the table and the column. To end it, copy what is worth keeping and set `allowDestructive: true`, or declare a stored field of that column's name, which keeps its values.
- The schema changes only at boot and through `sovrium migrate`. `sovrium reload` refreshes a running server's config identity without changing the schema.
- When the schema checksum has not changed, a restart runs no migration.
- Each migration records its time, schema version, checksum, the full schema and any rollback with its reason. Compare it with the activity log to see which schema was in force when data changed.

## Constraints refused before anything runs

- A new `required` field on a table that holds rows, with no `default`. Boot and `sovrium migrate --dry-run` name the table, the field and its row count. Give the field a `default`, or add it without `required` and turn `required` on once every row has a value. With a `default`, existing rows get it before the column becomes NOT NULL.
- A renamed table with no `id` in the config reads as one table removed and another added, and a table holding rows is never dropped. Add the `id` the message names.
- On PostgreSQL, a table with a row-level security policy set by hand that applies to the app's own database user, as `FORCE ROW LEVEL SECURITY` makes it. An edit stops when it copies the table (a changed formula, another primary key type, a new `min` or `max`, other choices), removes one of its fields without `allowDestructive: true`, or takes the table out of the config without `--allow-destructive`: the records the policy hides would be lost. The message gives the steps: stop the app, run `ALTER TABLE … NO FORCE ROW LEVEL SECURITY`, then `sovrium migrate`, then `FORCE` again, and start the app. A copied table has row-level security off and no policy: `ENABLE` it too, and create the policy again, before the start. Any other edit goes on.
- `sovrium migrate --check` reports a rewritten migration: a released migration file is pinned by its checksum, and a rewritten one would abort the upgrade. Restore the file as it shipped.

## Constraints when a migration fails

- The transaction rolls back, the schema stays as it was, and the server refuses to start: an invalid schema, a failing SQL statement, an unavailable database, a foreign-key or unique-constraint violation.
- Released migrations only go forward. To undo a deploy, restore the backup taken before it with the previous binary: **Upgrade and roll back a Sovrium app**. Take that backup before you migrate.
- Run the migration as its own deploy step, with no server and no port, so a failure has its own exit code and a deploy that cannot boot can still reach its database. It does nothing when there is nothing to do. **Migrating a Database** covers its modes.

```bash
sovrium migrate app.yaml && sovrium start app.yaml
```

## Prove it live

`sovrium migrate app.yaml --dry-run` names what would change and writes nothing; after the run, the same command reports nothing to do.
