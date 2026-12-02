# Outside Tables

> Serve a table whose rows live in an outside PostgreSQL table or view, read and written there at request time, under the app's own permissions.

A table's `source` names an outside PostgreSQL table or view. Sovrium reads and writes its rows there at each request, and copies nothing.

```yaml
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
  - id: 40
    name: customers
    source:
      connection: ops-db
      table: crm.customers
      primaryKey: customer_id
      columns: { email: email_address } # field: column, when the names differ
      write: [update]
    fields:
      - { id: 1, name: customer_id, type: integer }
      - { id: 2, name: email, type: email }
    permissions:
      read: [admin, member]
      update: [admin]
```

Give the source a database user granted only the mapped tables and the declared writes.

## Permissions

Role, field and row rules apply before any statement reaches the outside database. Writes need `write`.

:::details When a read or write is refused

- A caller the table does not admit gets `404`, and a field she may not read is never selected.
- The database user's grants are the fence for anything a read could trigger, such as a function call.
- A permission granting a create, update or delete that `write` does not declare is refused by `sovrium validate`.
- A write the outside database refuses (a unique column, a check) answers `409` with `SOURCE_REFUSED_WRITE` when the caller reads the whole table, or when a row she may read already holds the key she created. Otherwise it answers `404`, so a refusal never reveals a hidden row.
- The outside database judges its own foreign keys and unique columns on all its rows. An accepted key can tell a caller that a row she may not read exists: withhold that column's write from the role, or map a view that leaves those rows out.
- A bad request (an unknown filter operator, a value its field cannot hold, an impossible id) answers `400` or `404` without reaching the database.

:::

## What an outside table has

The records API, a `table`, a `list` and a single-record component serve it. Changes made in the database show on the next read.

:::details What it lacks, and roads `sovrium validate` refuses

- No created or updated stamps, authors, trash, history, comments, attachments, AI fields or cell colours, and no relationship, lookup, rollup or formula. A delete is the database's own delete.
- No `dataProtection` rule: a mask or a block would apply to none of its values. Keep values that need one in a table the app stores.
- Any automation step, a form that adds to it or offers its rows, `aiAccess` or an agent's tools or knowledge, a webhook, an app action, a page collection, and any other page component (a chart, a KPI, a calendar, a board). The message names the road and the table.
- A step that names it only when it runs (a template, a code step) fails naming the table. An MCP tool or an AI summary answers as for a table the caller may not read.
- Search leaves its rows out, and the console's tables overview does not count them.
- `PATCH` and `DELETE` on `/records/batch` answer `404`. A row whose key is the text `batch` is read with a filter on its key.
- A `mysql` connection is refused: this version reads PostgreSQL only.

:::

## Starting and connecting

At start, Sovrium checks every mapped column. An unreachable database answers `503` "source unavailable" until it comes back.

:::details Connection and start refusals

- A field with no column, or a column of a type it cannot hold, stops the start, naming the table, field and column.
- The `503` carries `Retry-After: 30`. A check every thirty seconds reconnects.
- TLS verifies the host's name by default, and a server without TLS is never used in clear text.
- `tls: { mode: disable }`, and any private address, need the host listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- A `503` never carries the host, database, user or the database's message. The server log names the connection and the kind of failure.
- A table the app already stored that now declares a `source` stops the start: give the outside table a new name and id. A table that drops its `source` starts empty in the app's database, and its rows stay outside.

:::

:::details Limits

- A page holds at most 100 rows. An export or erasure reads 1,000 rows per statement.
- A row over 1 MiB, or one that takes a page past 64 MiB, answers "source unavailable".
- At most 5 statements per source run at once, and 20 requests wait at most 5 seconds for a connection. The rest answer "source unavailable".
- A statement past the operator's `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` (10 seconds when unset), or whose caller left, is cancelled on the database.
- A `decimal` is answered as exact text and an `integer` beyond ±(2^53 − 1) as its exact digits, so a round trip never rounds.

:::

## Personal data

`personalData` on the source puts a person's outside rows in her data export and erasure. Her rows hold her verified email in `userField`. Erasure deletes them or blanks them (`anonymise`).

:::details Export and erasure in detail

- Matching ignores capitals. Index `lower(<email column>)` to keep it fast.
- `erasure: delete` deletes the rows. `anonymise` sets every mapped column but the key to `NULL`.
- Require email verification at sign-up (`requireEmailVerification`) to make every account's rows reachable.
- Without `personalData`, those rows are the database operator's to handle.
- Her export names every outside table that declares `personalData`, and the others her role may read. It carries her rows whatever her role and row rules allow, minus the fields her own field rules withhold, which an administrator's export of her keeps. A write-only field is in neither.
- An address counts as verified through a verification email, an accepted invitation, a sign-in link or code, or an identity provider that vouches for it. A changed address counts once confirmed.
- Before verification, each `personalData` table in her export says `recordsWithheld: address-not-verified`, and erasure leaves outside rows in place, recording `account.erasure_elsewhere_skipped`.
- With `anonymise`, every mapped column must accept an empty value, or the start is refused, naming the table and column. Unmapped columns are untouched.
- Her account is erased only once all her rows are. When the source fails, the account is kept, the audit log records `account.erasure_deferred`, and the next sweep retries. Thirty days late, it logs an error daily and records `account.erasure_overdue` once.

:::

## Configuration

<!-- sovrium:options TableSourceSchema -->
