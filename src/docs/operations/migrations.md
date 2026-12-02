# Schema Migrations

> Automatic schema evolution: Sovrium diffs your config against the database on boot, applies the migration in a transaction, validates checksums, and records a migration history.

You never write migration files. Edit the config and restart: Sovrium compares it with the database, applies the difference in one transaction, then serves traffic.

```yaml
name: my-app
tables:
  - id: 1
    name: users
    fields:
      - { id: 1, name: email, type: email }
      - { id: 2, name: phone, type: single-line-text } # new: Sovrium adds the column
```

## What a migration tracks

- **Structure**: adding, removing and renaming fields and tables.
- **Field properties**: type, constraints, default, options, `required`.
- **Indexes and views**: adding and dropping indexes, creating and updating table views.

To rename a field or a table without losing data, keep its `id` and change its `name`. **Table Indexes & Constraints** and **Table Validation** list the properties tracked.

:::details When a migration is refused

- **A new `required` field on a table that holds rows, with no `default`.** Boot and `sovrium migrate --dry-run` refuse it before running anything and name the table, the field and its row count. Give the field a `default`, or add it without `required` and turn `required` on once every row has a value. With a `default`, existing rows get it before the column becomes NOT NULL.
- **A renamed table with no `id` in the config.** It reads as one table removed and another added, and a table holding rows is never dropped. Add the `id` the message names.

:::

## Run it as its own step

Boot runs the migration, but `sovrium migrate` can run it first, with no server and no port:

```bash
sovrium migrate app.yaml && sovrium start app.yaml
```

A failed migration then has its own exit code, and a deploy that cannot boot can still reach its database. Each deploy can call it safely: it does nothing when there is nothing to do. **Migrating a Database** covers its three modes.

The schema changes only through these two paths. `sovrium reload` refreshes a running server's config identity without changing the schema.

## When a migration fails

The transaction rolls back, the schema stays as it was, and the server refuses to start. That covers an invalid schema, a failing SQL statement, an unavailable database and a foreign-key or unique-constraint violation.

Released migrations only go forward. To undo a deploy, restore the backup you took before it with the previous binary: see **Upgrade and roll back a Sovrium app**. Take that backup before you migrate.

:::details `sovrium migrate --check` reports a rewritten migration

A released migration file is pinned by its checksum. A rewritten one would abort the upgrade, so restore the file as it shipped.

:::

## Fast restarts and history

Sovrium stores a checksum of the schema. When it has not changed, a restart runs no migration. Each migration records its time, schema version, checksum, the full schema and any rollback with its reason. Compare it with the activity log to see which schema was in force when data changed.

## Related reading

- **Database Infrastructure**: the SQLite and PostgreSQL engines migrations target.
- **Table Indexes & Constraints**: the index and constraint definitions migrations apply.
- **Table Validation**: field- and table-level rules tracked across evolution.
- **Activity Monitoring**: the audit stream correlated against schema versions.
