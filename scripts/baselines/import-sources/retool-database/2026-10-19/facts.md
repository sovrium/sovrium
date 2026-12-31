# Retool Database facts for the table import

Retrieved 2026-10-19.

Each row: `VERIFIED` (a pinned vendor or PostgreSQL page states it), `UNVERIFIED` (searched, not
established from a primary source) or `DISPROVED`. The Retool classic-app page contract is
[`../../../design-system-adapters/retool/classic-2026-10-19/facts.md`](../../../design-system-adapters/retool/classic-2026-10-19/facts.md);
it covers apps, not Retool Database, and nothing below restates it.

## a. What Retool Database is

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Retool Database "combines a PostgreSQL database with a spreadsheet-like interface" | VERIFIED | https://docs.retool.com/data-sources/concepts/intro/retool-database |
| a2 | Self-hosted Retool configures Retool Database on the customer's own PostgreSQL, which the user can reach directly with their own credentials | VERIFIED | https://docs.retool.com/data-sources/concepts/intro/retool-database |
| a3 | The PostgreSQL major version Retool runs is not documented | UNVERIFIED | searched https://docs.retool.com/data-sources/concepts/intro/retool-database and https://docs.retool.com/data-sources/concepts/retool-database ; not stated. Matters for `pg_dump` (d3) |
| a4 | Each environment (production, staging...) has "an isolated set of tables"; schema changes are copied between environments by one-way migrations | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/multiple-environments |
| a5 | Whether each environment has its own connection URL, database or schema | UNVERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/multiple-environments does not say |
| a6 | The tables live in the `public` schema of the database the URL names | UNVERIFIED | not stated in any Retool page read; the fetcher lists schemas from `information_schema.tables` rather than assuming `public` (samples assume `public`) ; https://docs.retool.com/data-sources/guides/managed-services/retool-database/external-access |

## b. Getting a connection string (the fetch surface)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Retool provides connection strings "as PSQL commands and PostgreSQL connection URLs" for cloud-hosted organizations to access Retool Database externally | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/external-access |
| b2 | "Only admin users can view connection string information" | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/external-access |
| b3 | Cloud-hosted databases "are connected to the internet and can be accessed using the provided connection string" | VERIFIED | https://docs.retool.com/data-sources/concepts/intro/retool-database |
| b4 | UI location: Database in the nav bar, then reveal the Postgres connection URL (eye icon) | UNVERIFIED | community and third-party only: https://community.retool.com/t/how-to-access-retool-hosted-postgres-db-on-a-3rd-party/23371/7 , https://docs.stacksync.com/connectors/postgres/authorize-postgres/retool |
| b5 | The URL's host, port, SSL mode and whether the role is read-only | UNVERIFIED | the external-access page shows no example URL; the fetcher takes the URL verbatim and opens a `READ ONLY` transaction itself ; https://docs.retool.com/data-sources/guides/managed-services/retool-database/external-access |
| b6 | Some tools cannot parse connection strings with role names and passwords, so host, role and password may need entering separately | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/external-access |
| b7 | On the Free plan Retool pauses the service after one month of inactivity; existing connection strings stop working and new ones appear on resume | VERIFIED | https://docs.retool.com/data-sources/concepts/retool-database |

## c. Plan limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Cloud-hosted organizations store "the equivalent of 5GB of PostgreSQL data, with unlimited tables and rows"; Business and Enterprise can ask for more | VERIFIED | https://docs.retool.com/data-sources/concepts/retool-database , https://docs.retool.com/data-sources/concepts/intro/retool-database |
| c2 | Daily backups kept 7 days; changes cannot be reverted | VERIFIED | https://docs.retool.com/data-sources/concepts/retool-database |
| c3 | Connection limits, statement timeouts and rate limits on the external URL | UNVERIFIED | not stated on https://docs.retool.com/data-sources/concepts/retool-database ; no HTTP 429 exists on this surface, a Postgres error is the failure mode |

## d. Export paths

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | A table exports as CSV from the editor: right-click the table's tab and choose Export CSV (or Add in the toolbar, then Export CSV); the browser downloads it | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/export-data |
| d2 | Retool recommends CSV export over SQL for tables with many rows; no numeric export limit is given | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/export-data |
| d3 | `pg_dump` works against the connection URL | UNVERIFIED | Retool docs never mention it; community only: https://community.retool.com/t/export-retool-postgres-database/46090 (2024-08-26, "use the connection string and use any pg tool to dump the database", poster not identified as staff). `pg_dump` also refuses servers newer than its own major version (d6), and the Retool major version is unknown (a3) |
| d4 | Editor filters are not applied to the CSV export | UNVERIFIED | community only: https://community.retool.com/t/unable-to-export-database-values/48225 |
| d5 | `pg_dump --schema-only` dumps object definitions only; `--data-only` dumps data only; `-t` selects tables; formats `p` (plain SQL, default), `c`, `d`, `t` | VERIFIED | https://www.postgresql.org/docs/current/app-pgdump.html , `samples/pg-dump-schema-only.synthetic.sql` |
| d6 | `pg_dump` dumps servers back to 9.2 but "cannot dump from PostgreSQL servers newer than its own major version" | VERIFIED | https://www.postgresql.org/docs/current/app-pgdump.html |

## e. Field vocabulary

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Each Retool Database field "maps to a supported PostgreSQL column type"; Number lets the user pick integer, float or decimal; the full list lives in an interactive "Fields and PostgreSQL Types" app the docs page embeds | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/manage-fields |
| e2 | The complete list of Retool field types and their PostgreSQL types | UNVERIFIED | the embedded app did not render in the fetched page (https://docs.retool.com/data-sources/guides/managed-services/retool-database/manage-fields). Irrelevant to the fetch: the import reads the PostgreSQL types (`data_type`, `udt_name`), never Retool's labels |
| e3 | Defaults are a literal or an SQL expression (e.g. `CURRENT_DATE`); fields carry Nullable and Unique settings; UUID and auto-incrementing integer ID fields require unique values | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/manage-fields |
| e4 | A Foreign key field references a field with unique values (such as the primary key) in another table; many rows may reference the same row | VERIFIED | https://docs.retool.com/data-sources/guides/managed-services/retool-database/link-tables |
| e5 | Whether a Retool foreign key is a real PostgreSQL `FOREIGN KEY` constraint, and its ON DELETE action | UNVERIFIED | not stated on https://docs.retool.com/data-sources/guides/managed-services/retool-database/link-tables ; the samples assume a real constraint (`samples/table-constraints.synthetic.json`), and the import reads whatever `table_constraints` reports |

## f. PostgreSQL catalog shape the fetcher reads

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | `information_schema.columns` has 44 columns in this order: table_catalog, table_schema, table_name, column_name, ordinal_position, column_default, is_nullable, data_type, character_maximum_length, character_octet_length, numeric_precision, numeric_precision_radix, numeric_scale, datetime_precision, interval_type, interval_precision, character_set_*, collation_*, domain_*, udt_catalog, udt_schema, udt_name, scope_*, maximum_cardinality, dtd_identifier, is_self_referencing, is_identity, identity_generation, identity_start, identity_increment, identity_maximum, identity_minimum, identity_cycle, is_generated, generation_expression, is_updatable (PostgreSQL 18 docs) | VERIFIED | https://www.postgresql.org/docs/current/infoschema-columns.html ; `samples/information-schema-columns.synthetic.json` selects the subset the import uses |
| f2 | For arrays `data_type` is `ARRAY` and the element type is in `udt_name` (prefixed `_`, e.g. `_text`); user-defined and enum types also need `udt_name` | UNVERIFIED | `ARRAY` and the `_` prefix are PostgreSQL behaviour not restated on the pinned columns page; samples follow it ; https://www.postgresql.org/docs/current/infoschema-columns.html |
| f3 | `table_constraints.constraint_type` is `CHECK` (which includes not-null constraints), `FOREIGN KEY`, `PRIMARY KEY` or `UNIQUE`; the view also has `is_deferrable`, `initially_deferred`, `enforced`, `nulls_distinct` | VERIFIED | https://www.postgresql.org/docs/current/infoschema-table-constraints.html , `samples/table-constraints.synthetic.json` |
| f4 | `key_column_usage` lists the constrained (referencing) columns with `ordinal_position` and, for a foreign key, `position_in_unique_constraint` (else null); it does NOT name the referenced table | VERIFIED | https://www.postgresql.org/docs/current/infoschema-key-column-usage.html , `samples/key-column-usage.synthetic.json` |
| f5 | `constraint_column_usage` identifies, for a foreign key, "the columns that the foreign key references", so the FK target table and column come from it | VERIFIED | https://www.postgresql.org/docs/current/infoschema-constraint-column-usage.html , `samples/constraint-column-usage.synthetic.json` |
| f6 | PostgreSQL does not enforce unique constraint names within a schema, so joins on `constraint_name` must also match `table_schema` and `table_name` | VERIFIED | https://www.postgresql.org/docs/current/information-schema.html |
| f7 | `constraint_column_usage` shows only columns of tables owned by a currently enabled role, so a non-owner role can see an FK without its target; the fallback is `pg_catalog.pg_constraint` | UNVERIFIED | the privilege note was not in the fetched text of https://www.postgresql.org/docs/current/infoschema-constraint-column-usage.html ; re-read before relying on it |

## g. Plan matrix rows

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | Matrix: "Fetch: Postgres URL (`information_schema` + `COPY`)": a Postgres URL exists for cloud-hosted orgs, admins only | VERIFIED | b1, b2 ; https://docs.retool.com/data-sources/guides/managed-services/retool-database/external-access |
| g2 | Matrix: "Offline: `pg_dump` / CSV": CSV per table is documented; `pg_dump` is not documented by Retool | VERIFIED | d1 (CSV) ; d3 records `pg_dump` as UNVERIFIED ; https://docs.retool.com/data-sources/guides/managed-services/retool-database/export-data |
| g3 | Matrix: "Native Postgres types map almost 1:1": the fetcher reads PostgreSQL types, not Retool labels, so the mapping is PostgreSQL to Sovrium and Retool's field-type list is not needed | VERIFIED | e1 , f1 ; https://docs.retool.com/data-sources/guides/managed-services/retool-database/manage-fields |

## h. The E2E fixture database

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| h1 | The E2E harness creates a scratch PostgreSQL database on the test container, runs `samples/pg-dump-schema-only.synthetic.sql` as is, inserts `samples/rows.synthetic.json` parents first and resets each serial sequence to its maximum, and exposes the URL as `SOVRIUM_IMPORT_RETOOL_DB_URL` for the spec that asks for it | VERIFIED | specs/fixtures/retool-database.ts ; samples/rows.synthetic.json ; https://www.postgresql.org/docs/current/sql-createdatabase.html |
| h2 | The rows are synthetic: every `orders.customer_id` references an existing customer (FK `orders_customer_id_fkey`), `customers.email` and `orders.code` are UNIQUE and each holds one NULL, and the values cover `text[]`, `jsonb`, `numeric(10,2)`, `uuid`, `date` and `timestamptz` | VERIFIED | samples/rows.synthetic.json against samples/pg-dump-schema-only.synthetic.sql |
| h3 | A real Retool Database's server version, extensions and row values | UNVERIFIED | needs the sandbox account in the manifest ; https://docs.retool.com/data-sources/guides/managed-services/retool-database/external-access |

## Verdict for the plan

Feasible as planned for cloud-hosted organizations, with an admin providing the URL. Read the
schema through `information_schema` (join `table_constraints`, `key_column_usage` and
`constraint_column_usage` on schema, table and name) and the data with `COPY ... TO STDOUT (FORMAT
csv)` inside a read-only transaction. Do NOT depend on `pg_dump` (undocumented by Retool and
version-coupled); accept a user-supplied dump only as an offline input. The per-table CSV export is
the no-admin fallback and loses types, so it goes through the CSV inference. E2E uses a local
PostgreSQL loaded from `samples/pg-dump-schema-only.synthetic.sql`, never Retool. Defer:
multi-environment selection (ask which environment's URL) and self-hosted Retool (it is just the
customer's PostgreSQL, the same code path).
