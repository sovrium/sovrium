# PostgreSQL objects

> Extensions, enum and domain types, column types, table access methods, database functions, the triggers that run them and the secrets they read, declared for an app that runs on PostgreSQL.

The `postgres` block declares objects only PostgreSQL has: extensions, types and column types. It names the tables and fields `tables` already declares, so removing it lets the app run on SQLite again.

```yaml
postgres:
  extensions:
    - name: citext
    - name: pg_trgm
      version: '1.5'
    - name: hstore
      schema: extensions
  types:
    - { name: ticket_priority, kind: enum, values: [low, normal, urgent] }
    - { name: positive_amount, kind: domain, base: 'numeric(12,2)', check: 'VALUE > 0' }
  columns:
    members.username: citext
    members.external_ref: uuid
    tickets.priority: ticket_priority
    invoices.total: positive_amount
```

Functions, triggers and the secrets they read are in **Database Functions & Triggers**. Everything is applied in the migration's one transaction, so any failure rolls every change back.

<!-- sovrium:options PostgresSchema -->

:::details When the app refuses to start without PostgreSQL

Any `postgres` block, even an empty one, needs PostgreSQL. `sovrium validate` reads `DATABASE_URL` to learn the engine, without connecting. A start stops before migrating anything: `This app declares a postgres block, which needs a PostgreSQL database: set DATABASE_URL to one, or remove the block.`

:::

## Extensions

An extension is installed when the server provides it. Without `version`, it is created at the server's default and never updated. With `version`, it is created at or updated to that version. `schema` defaults to `public`; a named schema is created, and its types are written qualified (`extensions.hstore`).

An extension already installed, by hand or by your host, is adopted and never dropped. One Sovrium created and the config no longer declares is dropped once nothing uses it.

:::details Which extensions you may declare

`address_standardizer`, `address_standardizer_data_us`, `autoinc`, `bloom`, `btree_gin`, `btree_gist`, `citext`, `cube`, `dict_int`, `dict_xsyn`, `earthdistance`, `fuzzystrmatch`, `h3`, `h3_postgis`, `hstore`, `hypopg`, `index_advisor`, `insert_username`, `intagg`, `intarray`, `isn`, `lo`, `ltree`, `moddatetime`, `pg_hashids`, `pg_jsonschema`, `pg_trgm`, `pg_uuidv7`, `pgcrypto`, `pgroonga`, `pgrouting`, `plpgsql`, `postgis`, `postgis_raster`, `postgis_sfcgal`, `postgis_topology`, `refint`, `rum`, `seg`, `tablefunc`, `tcn`, `timescaledb`, `tsm_system_rows`, `tsm_system_time`, `unaccent`, `uuid-ossp`, `vector`.

`sovrium validate` refuses any other, and names what a dangerous one reaches: the server's files (`file_fdw`, `adminpack`), the network (`http`, `pg_net`), other databases (`dblink`, `postgres_fdw`, `wrappers`, any `_fdw`), unsandboxed languages (`plpython3u` and any `pl…u`), scheduled jobs (`pg_cron`, `pg_background`), raw storage (`pageinspect`, `pg_surgery`, `pg_walinspect`) or other sessions' statements (`pg_stat_statements`).

:::

:::details When an extension stops the start

- The server does not provide it, or not at that `version`. The error lists the versions it offers.
- A `version` the installed one cannot reach, such as a downgrade.
- An extension to drop that something else still uses, such as a table made by hand or an index. Sovrium never drops with `CASCADE`, names both, and changes nothing.

:::

## Declared types

A `kind: enum` lists its values in sort order. A `kind: domain` narrows a `base` type with an optional `check` on `VALUE`, written in the formula language (`VALUE > 0`, `VALUE BETWEEN 1 AND 100`), and enforced on every write. A type Sovrium created is dropped once no column uses it.

:::details When a declared type is refused

- Removing a value from an enum stops the start: PostgreSQL cannot remove one. Appending a value is fine.
- A `check` that reads a column or a table, or holds anything but formula operators and functions, is refused when the config is read.

:::

## Column types

`columns` stores a field in another type: a built-in one (`uuid`, `tstzrange`, `inet`), an extension's (`citext`, `vector(3)`, `hstore`) or a declared one.

- It applies to `single-line-text`, `long-text`, `email`, `url`, `phone-number` and `single-select` fields, and to `integer` or `decimal` fields only as a domain over a number.
- The records API reads and writes the type's text form (`[1,2,3]` for a `vector(3)`), or numbers for a numeric domain.
- Filters, sorts and exports use the type's own rules, so `equals` on `citext` ignores case.
- A value the type refuses answers `400`, and nothing is stored.
- Removing an entry converts the column back, keeping each value's text form.

:::details When a column type is refused

- A type that is not one name with optional numbers in parentheses or `[]` (`vector(3)`, `numeric(12,2)`, `text[]`).
- An unknown table or field, another field kind (computed and system fields included), a translatable field, or a table whose rows live in another database.
- A single-select stored in an enum whose values differ from its options.
- At start, a type the database does not know, naming the field and the table.

:::

## Table access methods

The operator picks the table access method, not the app: `DATABASE_TABLE_ACCESS_METHOD` on the server places every new table in it, such as `orioledb`. A table created before keeps its method.

## Related reading

- **Database Functions & Triggers**: `functions`, `triggers` and `secrets` in the same block.
