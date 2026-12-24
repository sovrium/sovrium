# PostgreSQL Extensions

> Install a PostgreSQL extension such as `citext`, `pg_trgm`, `postgis` or `vector` from the `postgres` block, which ones are allowed, and what stops the start.

Use when the person asks: "add pgvector for embeddings", "install PostGIS", "enable case-insensitive text with citext".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
postgres:
  extensions:
    - name: citext
    - { name: pg_trgm, version: '1.5' }
    - { name: hstore, schema: extensions }
```

## Constraints on installing

- An extension is installed when the server provides it. Without `version`, it is created at the server's default and never updated. With `version`, it is created at or updated to that version.
- `schema` defaults to `public`; a named schema is created, and its types are written qualified (`extensions.hstore`).
- An extension already installed, by hand or by your host, is adopted and never dropped. One Sovrium created and the config no longer declares is dropped once nothing uses it.
- The start stops when the server does not provide it, or not at that `version` (the error lists the versions it offers), or on a `version` the installed one cannot reach, such as a downgrade.
- The start stops on an extension to drop that something else still uses, such as a table made by hand or an index. Sovrium never drops with `CASCADE`, names both, and changes nothing.

## Constraints on which ones

- Allowed: `address_standardizer`, `address_standardizer_data_us`, `autoinc`, `bloom`, `btree_gin`, `btree_gist`, `citext`, `cube`, `dict_int`, `dict_xsyn`, `earthdistance`, `fuzzystrmatch`, `h3`, `h3_postgis`, `hstore`, `hypopg`, `index_advisor`, `insert_username`, `intagg`, `intarray`, `isn`, `lo`, `ltree`, `moddatetime`, `pg_hashids`, `pg_jsonschema`, `pg_trgm`, `pg_uuidv7`, `pgcrypto`, `pgroonga`, `pgrouting`, `plpgsql`, `postgis`, `postgis_raster`, `postgis_sfcgal`, `postgis_topology`, `refint`, `rum`, `seg`, `tablefunc`, `tcn`, `timescaledb`, `tsm_system_rows`, `tsm_system_time`, `unaccent`, `uuid-ossp`, `vector`.
- `sovrium validate` refuses any other, and names what a dangerous one reaches: the server's files (`file_fdw`, `adminpack`), the network (`http`, `pg_net`), other databases (`dblink`, `postgres_fdw`, `wrappers`, any `_fdw`), unsandboxed languages (`plpython3u` and any `pl…u`), scheduled jobs (`pg_cron`, `pg_background`), raw storage (`pageinspect`, `pg_surgery`, `pg_walinspect`) or other sessions' statements (`pg_stat_statements`).

## Prove it live

`sovrium validate` accepts `citext` and refuses `pg_cron`, naming scheduled jobs; after a start, `SELECT extname FROM pg_extension` lists `citext`.
