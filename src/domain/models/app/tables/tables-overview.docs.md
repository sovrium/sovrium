# Tables Overview

> Configure data tables: structure, table-level properties, and the base field properties every field type shares.

A table is one kind of record, such as contacts or orders, and its `fields` are the columns each record stores. It needs a `name` and at least one field.

```yaml
tables:
  - id: 1 # left out, it comes from the table's position
    name: Contacts
    fields:
      - { id: 1, name: email, type: email, required: true, unique: true }
      - { id: 2, name: full_name, type: single-line-text, required: true }
      - { id: 3, name: created_at, type: created-at }
```

Pages, forms, automations and the APIs all read and write these tables. Keys, unique rules, views, permissions and webhooks are optional layers on top.

## A richer table

```yaml
tables:
  - id: 2
    name: Products
    fields:
      - { id: 1, name: sku, type: single-line-text, required: true, unique: true }
      - { id: 2, name: title, type: single-line-text, required: true }
      - { id: 3, name: description, type: long-text }
      - { id: 4, name: price, type: currency, required: true, currency: USD }
      - { id: 5, name: in_stock, type: checkbox, default: true }
    primaryKey: { type: auto-increment, field: id }
    permissions:
      read: all
      create: [admin, editor]
      update: [admin, editor]
      delete: [admin]
```

A `relationship` field creates its own foreign key. Use `foreignKeys` only for a reference spanning several columns. A top-level `unique` entry naming several fields becomes a unique index.

## Naming a table for people

`name` names the database table, the `/api/tables/{name}` path and every reference in your config, so keep it short and stable. `label` and `labelPlural` are what a person reads:

```yaml
tables:
  - name: invoice_lines
    label: Ligne de facture # one record: "Edit Ligne de facture"
    labelPlural: Lignes de facture # the collection: sidebar, grid, command palette
    fields:
      - { id: 1, name: description, type: single-line-text }
```

Without `labelPlural`, Sovrium uses `label`, then `name`. Without `label`, it uses `name`; it never guesses a singular from the plural. Either may be a `$t:<key>` translation key. Exported files keep the `name` in their file name (`invoice_lines-2026-10-14.csv`).

The operator console shows a table or field with no label as its name made readable: `site_visits` reads `Site visits`.

## Soft delete is the default

Deleting a record sets `deleted_at` and `deleted_by`, so it can be restored. `?permanent=true` erases it for good, and `?purge=true` also removes its files, both admin-only: see **Records: Soft Delete and Restore**.

Without `allowDestructive: true`, a migration that would drop a column still in the database stops with an error instead of deleting its data.

## Base field properties

Every field type shares the base properties listed under Configuration. `default` is not one of them: each field-type article says whether its types accept one. A field with both `required` and `default` may be left out of a write, and the column supplies the value.

Tables can also read their rows from another database: see **Outside Tables**.

## Configuration

<!-- sovrium:options TableSchema depth=1 -->

<!-- sovrium:options BaseFieldSchema -->
