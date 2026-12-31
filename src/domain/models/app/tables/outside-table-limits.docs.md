# Outside Table Limits

> What a table served from an outside PostgreSQL database lacks, what stops its start, and its row, size and connection limits.

Use when the person asks: "why can't my automation use the outside table", "the outside table says source unavailable", "can I add a formula to the outside table", "how many rows does one page of the outside table hold".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: OPS_DB_HOST }, { key: OPS_DB_USER }, { key: OPS_DB_PASSWORD }]
connections:
  - {
      name: ops-db,
      type: postgres,
      props:
        {
          host: $env.OPS_DB_HOST,
          database: operations,
          username: $env.OPS_DB_USER,
          password: $env.OPS_DB_PASSWORD,
        },
    }
tables:
  - name: tickets
    source: { connection: ops-db, table: support.tickets, primaryKey: ticket_id }
    fields:
      [{ id: 1, name: ticket_id, type: integer }, { id: 2, name: subject, type: single-line-text }]
```

## Constraints on what it lacks

- The records API, a `table`, a `list` and a single-record component serve it.
- No created or updated stamps, authors, trash, history, comments, attachments, AI fields or cell colours, and no relationship, lookup, rollup or formula. A delete is the database's own delete.
- No `dataProtection` rule: a mask or a block would apply to none of its values. Keep values that need one in a table the app stores.
- Refused by `sovrium validate`, naming the road and the table: any automation step, a form that adds to it or offers its rows, an agent's tools or knowledge, a webhook, an app action, a page collection, and any other page component (a chart, a KPI, a calendar, a board).
- A step that names it only when it runs (a template, a code step) fails naming the table. An MCP tool or an AI summary answers as for a table the caller may not read.
- Search leaves its rows out, and the console's tables overview does not count them.
- `PATCH` and `DELETE` on `/records/batch` answer `404`. A row whose key is the text `batch` is read with a filter on its key.
- A `mysql` connection is refused: this version reads PostgreSQL only.

## Constraints on start and connection

- At start, Sovrium checks every mapped column. A field with no column, or a column of a type it cannot hold, stops the start, naming the table, field and column.
- An unreachable database answers `503` "source unavailable", with `Retry-After: 30`, until it comes back; a check every thirty seconds reconnects. A `503` never carries the host, database, user or the database's message; the server log names the connection and the kind of failure.
- TLS verifies the host's name by default, and a server without TLS is never used in clear text. `tls: { mode: disable }`, and any private address, need the host listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- When `SOVRIUM_EGRESS_ALLOW_HOSTS` is set, it must name the host too. Otherwise the app starts, the connection's tables answer `503`, and the log says "address refused".
- A table the app already stored that now declares a `source` stops the start: give the outside table a new name and id. A table that drops its `source` starts empty in the app's database, and its rows stay outside.

## Constraints on size

- A page holds at most 100 rows. An export or erasure reads 1,000 rows per statement.
- A row over 1 MiB, or one that takes a page past 64 MiB, answers "source unavailable".
- At most 5 statements per source run at once, and 20 requests wait at most 5 seconds for a connection. The rest answer "source unavailable".
- A statement past `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` (10 seconds when unset), or whose caller left, is cancelled on the database.
- A `decimal` is answered as exact text and an `integer` beyond ±(2^53 − 1) as its exact digits, so a round trip never rounds.

## Prove it live

`sovrium validate app.yaml` names the automation and the table when an automation step writes to `tickets`. With the database stopped, `GET /api/tables/tickets/records` answers `503` with `Retry-After: 30`.
