# Validation

> The two layers a table's data passes through: config-time decoding when the app boots, and per-write record checks.

Sovrium checks your configuration when the app starts, and every write against field rules, constraints and permissions. Run the start-up check yourself before deploying:

```bash
sovrium validate app.yaml
```

A malformed table stops the boot, naming its path.

## Field-level rules

Each field-type article lists its own rules.

| Rule                  | Applies to                                       | Effect                                                                                                     |
| --------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `required`            | every field                                      | A value must be present on every record                                                                    |
| `unique`              | every field                                      | No two records may share the value                                                                         |
| `min` / `max`         | `integer`, `decimal`, `currency`, `percentage`   | The value falls within the inclusive range                                                                 |
| `precision`           | `decimal` (1–10), `currency`/`percentage` (0–10) | Restricts the number of decimal places                                                                     |
| `currency`            | `currency`                                       | A valid ISO 4217 three-letter code                                                                         |
| `maxLength`           | `rich-text`, `ai-summary`                        | Caps the character length. A `rich-text` write over the cap is refused; an `ai-summary` is truncated to it |
| `maxSelections`       | `multi-select`                                   | Caps the choices, and cannot exceed the option count                                                       |
| `options`             | `single-select`, `multi-select`, `status`        | Values come from the declared option list                                                                  |
| format                | `email`, `url`                                   | RFC 5322, and an absolute `http` or `https` address                                                        |
| `targetLanguage`      | `ai-translate`                                   | An ISO 639-1 code, optionally region-suffixed                                                              |
| `categories` / `tags` | `ai-categorize` / `ai-tag`                       | At least two entries, with no duplicates                                                                   |

The `email` and `url` formats hold on every write road. A batch with one bad record stores none.

## Cross-field rules

A CHECK constraint states a condition over the table's fields in the formula language:

```yaml
constraints:
  - { name: chk_end_after_start, check: 'end_date > start_date' }
  - { name: chk_active_members_have_email, check: '(is_active = false) OR (email IS NOT NULL)' }
```

A check calling a function outside the formula language, or naming something that is not a field, is refused at load. For a rule on the record's state with a message the writer reads, use **Table Rules**.

## Uniqueness

`unique: true` on a field, or a top-level `unique: [{ fields: [tenant_id, slug] }]`, covers the records not in the trash. A value held only by a deleted record can be used again. Its `where` and `name` are in **Indexes & Constraints**.

:::details When a unique value is refused

- Restoring a record while another holds its value answers `409`.
- A clash with a record the writer may not read answers `404`, never `409`.
- Two `unique` entries of one table giving the same `name` are refused, naming it.
- A unique key a `foreignKeys` entry references stays unique over deleted records too.
- Turning `unique` on for an existing field is refused while two live rows share a value. The error names the table, the field, the row count and the values; clean the rows or revert the edit. A new unique field with a default is refused the same way when the table holds two live records.

:::

:::details What else stops the boot

- A duplicate field name or id within a table.
- A field or table name not matching `^[a-z][a-z0-9_]*` after sanitisation, or over 63 characters. A table name may also hold hyphens and plain spaces, but no tab or line break.
- A few SQL words, `order` among them. Most keywords, such as `values`, are fine.
- A database's own row names: `rowid`, `oid`, `ctid`, `xmin`, `xmax`, `cmin`, `cmax`, `tableoid`. A name that only contains one, such as `row_id`, is fine.
- Two tables with the same stored name: `Open Deals`, `open_deals` and `open-deals` all become `open_deals`.
- A stored name the engine uses itself (`user_access`, `design_system_specimens`) or a many-to-many link table already takes. A link table is named source first: `orders_clients`.
- On SQLite, a table, link table or view stored under the name of one of the engine's indexes (SQLite keeps indexes and tables in one namespace, letter case ignored), or under a name starting with `sqlite_`. On PostgreSQL the same config starts with a warning until 0.49, which refuses it on both engines; so do the two webhook delivery log indexes, `idx_webhook_deliveries_webhook_name` and `idx_webhook_deliveries_created_at`, in an app without webhooks.
- A duplicate index or constraint name, or one not matching the identifier pattern.
- A primary key, index, `unique` entry, permission, view, webhook or formula naming a missing field.
- A `count`, `rollup` or `lookup` naming no `relationship` field of its table.
- A duplicate webhook name, or a `payload` selector naming a missing field (`id` always counts).

:::
