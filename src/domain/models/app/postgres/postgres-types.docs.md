# PostgreSQL Types and Column Types

> Declare an enum or a domain type in the `postgres` block, and store a field in a built-in, extension or declared PostgreSQL type such as `uuid`, `citext` or `vector(3)`.

Use when the person asks: "store this field as a uuid", "amounts must always be positive in the database", "keep embeddings in a vector column".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - id: 1
    name: invoices
    fields:
      - { id: 1, name: total, type: decimal }
      - { id: 2, name: priority, type: single-select, options: [low, normal, urgent] }
postgres:
  types:
    - { name: ticket_priority, kind: enum, values: [low, normal, urgent] }
    - { name: positive_amount, kind: domain, base: 'numeric(12,2)', check: 'VALUE > 0' }
  columns:
    invoices.total: positive_amount
    invoices.priority: ticket_priority
```

## Constraints on declared types

- A `kind: enum` lists its values in sort order. Removing a value stops the start: PostgreSQL cannot remove one. Appending a value is fine.
- A `kind: domain` narrows a `base` type with an optional `check` on `VALUE`, written in the formula language (`VALUE > 0`, `VALUE BETWEEN 1 AND 100`), and enforced on every write.
- A `check` that reads a column or a table, or holds anything but formula operators and functions, is refused when the config is read.
- A type Sovrium created is dropped once no column uses it.

## Constraints on column types

- `columns` takes a built-in type (`uuid`, `tstzrange`, `inet`), an extension's (`citext`, `vector(3)`, `hstore`) or a declared one.
- It applies to `single-line-text`, `long-text`, `email`, `url`, `phone-number` and `single-select` fields, and to `integer` or `decimal` fields only as a domain over a number.
- The records API reads and writes the type's text form (`[1,2,3]` for a `vector(3)`), or numbers for a numeric domain. Filters, sorts and exports use the type's own rules, so `equals` on `citext` ignores case.
- A value the type refuses answers `400`, and nothing is stored. Removing an entry converts the column back, keeping each value's text form.
- Refused: a type that is not one name with optional numbers in parentheses or `[]` (`vector(3)`, `numeric(12,2)`, `text[]`); an unknown table or field; another field kind (computed and system fields included); a translatable field; a table whose rows live in another database; a single-select stored in an enum whose values differ from its options.
- At start, a type the database does not know stops it, naming the field and the table.

## Prove it live

`POST /api/tables/invoices/records` with `{ "fields": { "total": -5 } }` answers `400` and stores nothing; `{ "fields": { "total": 120 } }` is stored.
