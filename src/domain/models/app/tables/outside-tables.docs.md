# Outside Tables

> Serve a table whose rows live in an outside PostgreSQL table or view, read and written there at request time, under the app's own permissions.

Use when the person asks: "show the customers from our existing database", "edit rows of our ops database from the app", "use our CRM's PostgreSQL table without copying it", "plug the app into a database we already have".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: OPS_DB_HOST }, { key: OPS_DB_USER }, { key: OPS_DB_PASSWORD }, { key: OPS_DB_CA }]
connections:
  - name: ops-db
    type: postgres
    props:
      host: $env.OPS_DB_HOST
      database: operations
      username: $env.OPS_DB_USER
      password: $env.OPS_DB_PASSWORD
      tls: { mode: verify-full, ca: $env.OPS_DB_CA }
tables:
  - name: customers
    source:
      connection: ops-db
      table: crm.customers
      primaryKey: customer_id
      columns: { email: email_address } # field: column, when the names differ
      write: [update]
    fields:
      - { id: 1, name: customer_id, type: integer }
      - { id: 2, name: email, type: email }
    permissions: { read: [admin, member], update: [admin] }
```

## Constraints on reads and writes

- Sovrium reads and writes the rows in the outside table at each request, and copies nothing. Changes made in the database show on the next read.
- Give the source a database user granted only the mapped tables and the declared writes. Its grants are the fence for anything a read could trigger, such as a function call.
- Role, field and row rules apply before any statement reaches the outside database. Writes need `write`; a permission granting a create, update or delete that `write` does not declare is refused by `sovrium validate`.
- A caller the table does not admit gets `404`, and a field she may not read is never selected. On a table without row rules the account's role and groups decide: a role held on one record opens nothing here.
- A write carrying a field she may neither read nor write is refused with `400`, exactly as one carrying a field the table does not have. The answer names the field only when the table hides none from her. Nothing is written.
- A write the outside database refuses (a unique column, a check) answers `409` with `SOURCE_REFUSED_WRITE` when the caller reads the whole table, or when a row she may read already holds the key she created. Otherwise it answers `404`, so a refusal never reveals a hidden row.
- The outside database judges its own foreign keys and unique columns on all its rows. An accepted key can tell a caller that a row she may not read exists: withhold that column's write from the role, or map a view that leaves those rows out.
- A bad request (an unknown filter operator, a value its field cannot hold, an impossible id) answers `400` or `404` without reaching the database.
- What an outside table lacks, its start checks and its limits: **Outside Table Limits**. A person's rows in her export and erasure: **Personal Data in Outside Tables**.

## Prove it live

Signed in as a member, `GET /api/tables/customers/records` lists the rows of `crm.customers`. A `PATCH` of `email` by an admin changes `email_address` in the outside database, which the next `GET` shows.

<!-- sovrium:options TableSourceSchema -->
