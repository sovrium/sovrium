# Dropping and Renaming Tables

> What a migration does when the config stops declaring a table that holds rows, how to consent to the drop once, and how to rename a table with its rows.

Use when the person asks: "delete the old campaigns table", "rename Clients to Customers without losing data", "the deploy refuses because a table would be dropped", "I removed a table and it is still there".

## Operation

To rename, `rename_label` changes only what the app calls a thing; to rename the table itself, edit the config below. To drop a table that still holds rows, the person's AI reads the plan, then runs once:

```console
$ sovrium migrate app.yaml --dry-run
  would drop table archived_campaigns (3 rows)
$ sovrium migrate app.yaml --allow-destructive
```

## Config

Renaming a table: keep its `id` and change its `name`.

```yaml
tables:
  - id: 3
    name: customers # was: clients
    fields:
      - { id: 1, name: company, type: single-line-text }
```

## Dropping a table

A table your config no longer declares but which still holds rows is never dropped on its own: `--dry-run` prints `would drop table archived_campaigns (3 rows)` and exits 1, `--check` exits 1, and `migrate` and `start` refuse, naming the command to run.

- `--allow-destructive` applies only the drops the plan named. The dropped tables' records are removed for good.
- Their history entries stay, naming who changed what and when, without the values they held. So do the MCP tool calls about them, without their arguments or answers. Their shares, access grants, comments and notifications are deleted.
- The files their records held are removed from storage too, unless a record of a table the config still declares holds the same file. The comments on their records go as well, with the files attached to them. A file that cannot be removed is named in the output and removed on a later retry; the drop still completes.
- A signing request on a dropped table with no retention date yet, still open or captured on a record, is let go at the next retention pass, even one sent before the table was renamed. One whose flow set a retention keeps it.

## Constraints

- An empty removed table is dropped without asking.
- The `<name>_base` tables and many-to-many junction tables belong to your config and are never dropped as leftovers.
- A table's `allowDestructive: true` is a different consent, for a table that still exists: it lets a migration drop a column records fill, clear a choice that is no longer offered, clear a value the new field type cannot hold, and cut one it can hold only in part (`19.99` as an integer). `--dry-run` names those values. A column no record fills drops without it.
- A rename moves the rows, with its `<name>_base` and its many-to-many link tables. The plan says `would rename table <old> to <new> (rows kept)`. The records' history, shares, access grants, comments and links move with them.
- A signing request keeps the table name it was sent under, part of its evidence, and is read as the renamed table: it can still be signed, it stays in the list, and it still goes with its record.
- Without a written `id`, a new name reads as a drop plus an add, and a populated old table is refused with the `id` to declare (`declare it with id: 3`). Add the `id` rather than `--allow-destructive`, which deletes the rows.

## Prove it live

`sovrium migrate app.yaml --dry-run` prints `would rename table clients to customers (rows kept)` and exits 0; after the migration the records are listed under the new name.
