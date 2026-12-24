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
- To rename a field or a table without losing data, keep its `id` and change its `name`.
- The schema changes only at boot and through `sovrium migrate`. `sovrium reload` refreshes a running server's config identity without changing the schema.
- When the schema checksum has not changed, a restart runs no migration.
- Each migration records its time, schema version, checksum, the full schema and any rollback with its reason. Compare it with the activity log to see which schema was in force when data changed.

## Constraints refused before anything runs

- A new `required` field on a table that holds rows, with no `default`. Boot and `sovrium migrate --dry-run` name the table, the field and its row count. Give the field a `default`, or add it without `required` and turn `required` on once every row has a value. With a `default`, existing rows get it before the column becomes NOT NULL.
- A renamed table with no `id` in the config reads as one table removed and another added, and a table holding rows is never dropped. Add the `id` the message names.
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
