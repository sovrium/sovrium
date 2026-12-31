# Tables Overview

> Configure data tables: structure, table-level properties, and the base field properties every field type shares.

Use when the person asks: "keep track of my clients and their invoices", "add a list of products", "call the table Customers on screen", "can I get a deleted record back?", "remove a column".

## Operation

`add_entities` adds kinds of thing with their details; `rename_label` changes what a table is called on screen:

```bash
sovrium op add_entities --json '{"entities": [{"name": "Clients", "fields": [{"name": "Email", "kind": "email", "required": true}]}]}'
sovrium op rename_label --json '{"from": "Clients", "to": "Customers"}'
```

Keys, unique rules, `primaryKey` and `allowDestructive` have no operation yet: edit the config.

## Config

A table is one kind of record (contacts, orders); its `fields` are the columns each record stores. It needs a `name` and at least one field.

```yaml
tables:
  - name: invoice_lines
    label: Invoice line # one record: "Edit Invoice line"
    labelPlural: Invoice lines # the collection: sidebar, grid, command palette
    fields:
      - { id: 1, name: sku, type: single-line-text, required: true, unique: true }
      - { id: 2, name: description, type: long-text }
      - { id: 3, name: price, type: currency, required: true, currency: EUR }
      - { id: 4, name: in_stock, type: checkbox, default: true }
    primaryKey: { type: auto-increment, field: id }
```

<!-- sovrium:options TableSchema depth=1 -->

<!-- sovrium:options BaseFieldSchema -->

## Constraints

- `name` names the database table, the `/api/tables/{name}` path and every reference in the config: keep it short and stable. Exported files keep it (`invoice_lines-2026-10-14.csv`).
- Without `labelPlural`, Sovrium uses `label`, then `name`. Without `label`, it uses `name`; it never guesses a singular from the plural. Either may be a `$t:<key>` translation key.
- The operator console shows a table or field with no label as its name made readable: `site_visits` reads `Site visits`.
- A table's `id`, left out, comes from its position in the list.
- A `relationship` field creates its own foreign key. Use `foreignKeys` only for a reference spanning several columns. A top-level `unique` entry naming several fields becomes a unique index.
- `default` is not a base property: each field-type article says whether its types accept one. A field with both `required` and `default` may be left out of a write; the column supplies the value.
- Deleting a record sets `deleted_at` and `deleted_by`, so it can be restored. `?permanent=true` erases it for good, comments included, and `?purge=true` also removes the files of its attachment and `signature` fields that no other record names, both admin-only: **Records: Soft Delete and Restore**.
- Without `allowDestructive: true`, a migration that would drop a column some record fills, or clear a value (a removed choice, a value the new field type cannot hold), stops with an error and changes nothing. A column no record fills is dropped without asking, as an empty removed table is, and its history with it. So is the column of a formula a stored field takes the place of, while it holds only what the formula works out.
- With it, a cleared record is left empty, or takes the field's `default` when the field is `required`. A required field with no `default` stops the migration: declare one first.
- `sovrium migrate --dry-run` names the values that would be cleared, with their rows. A choice respelled with other capitals or accents is the same choice: its records follow.
- Who may read and write a table: **Table Permissions**. Rows read from another database: **Outside Tables**.

## Prove it live

`sovrium validate` passes, and after a start `GET /api/tables` lists `invoice_lines` with its label.
