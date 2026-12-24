# Configuration Refusals at Start

> The table names, field names and references the config check refuses when the app starts, each stopping the boot and naming its path.

Use when the person asks: "why won't my app start", "can I call a field order", "sovrium validate says the name is reserved", "two of my tables clash".

## Operation

No operation ships for this yet: edit the config below, then run `sovrium validate`.

## Config

```yaml
tables:
  - name: open_deals # Open Deals, open-deals and open_deals all store as open_deals
    fields:
      - { id: 1, name: sort_order, type: integer } # order alone is refused
      - { id: 2, name: row_id, type: integer } # rowid is refused; a name that only contains it is fine
```

## Constraints on names

- A duplicate field name or id within a table.
- A field or table name not matching `^[a-z][a-z0-9_]*` after sanitisation, or over 63 characters. A table name may also hold hyphens and plain spaces, but no tab or line break.
- A few SQL words, `order` among them. Most keywords, such as `values`, are fine.
- A database's own row names: `rowid`, `oid`, `ctid`, `xmin`, `xmax`, `cmin`, `cmax`, `tableoid`. A name that only contains one, such as `row_id`, is fine.
- Two tables with the same stored name: `Open Deals`, `open_deals` and `open-deals` all become `open_deals`.
- A stored name the engine uses itself (`user_access`, `design_system_specimens`) or a many-to-many link table already takes. A link table is named source first: `orders_clients`.
- A table, link table or view stored under a name the engine keeps, on every engine: one of the engine's index names (SQLite keeps indexes and tables in one namespace, letter case ignored), a name starting with `sqlite_`, or one of the two webhook delivery log indexes, `idx_webhook_deliveries_webhook_name` and `idx_webhook_deliveries_created_at`. Rename the table or the view.
- A duplicate index or constraint name, or one not matching the identifier pattern.

## Constraints on references

- A primary key, index, `unique` entry, permission, view, webhook or formula naming a missing field.
- A `count`, `rollup` or `lookup` naming no `relationship` field of its table.
- A duplicate webhook name, or a `payload` selector naming a missing field (`id` always counts).
- A malformed table stops the boot, naming its path.

## Prove it live

`sovrium validate app.yaml` prints `Valid configuration` for the config above; renaming `sort_order` to `order` makes it fail, naming the field's path.
