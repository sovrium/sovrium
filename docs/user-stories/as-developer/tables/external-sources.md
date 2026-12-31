# Outside Table Sources

> **Feature Area**: Tables - Outside Table Sources
> **Schema**: `src/domain/models/app/tables/source.ts` (a table's `source`), `src/domain/models/app/connections/sql-source.ts` (the `postgres` and `mysql` connections)
> **E2E Specs**: `specs/tables/external-sources.spec.ts` (while the file holds one story; with a second, one file per story under `specs/tables/external-sources/`)
> **Decision**: DEC-1538 and its Amendments A1, A2 and A3; ADR-064 (the table-source port)
> **Status**: `[~]` Partial — the first story is implemented on PostgreSQL (DEC-1538 Amendment A3); a `mysql` connection is refused at validate until MySQL and MariaDB can be tested against their own containers; the other stories are deferred

---

## Overview

A team that already keeps its customers, invoices or stock in its own PostgreSQL or MySQL database wants an app over that data, not a copy of it. Retool reads such databases in place; Supabase queries another Postgres database as tables through its foreign data wrappers. Sovrium serves the data it holds, and `sovrium import` makes a second copy, which drifts.

A table can now name an outside table as its **source**. Its rows are read, and where the source says so written, in the outside database at the moment of the request. Nothing is copied, nothing is migrated, and the app's own permissions decide who sees and changes what, exactly as on a table the app stores.

### What others do

| Product          | Model                                                                                              | What Sovrium takes                                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Retool           | A resource per database; a query per component, written by the builder, run with the resource user | Reading in place; not the free SQL written in each screen                                                                                       |
| Supabase         | Foreign data wrappers: an outside table appears as a table of the project's own Postgres           | The table shape; not the wrapper inside the database (SQLite is the default engine, and the wrapper would keep the credentials in the database) |
| NocoDB, Baserow  | An external data source added to a base, its tables listed beside the base's own                   | One permission model for both kinds of table                                                                                                    |
| Airtable, Notion | Sync: rows copied in on a schedule                                                                 | Nothing: a copy drifts, and this is the drift the source removes                                                                                |

### What the story leaves for later

- **Declared statements and a query step** (`-002`), **a statement as a page data source** (`-003`), **GraphQL** (`-004`), **the team's own process** (`-006`), **message queues** (`-007`), **one view over several sources** (`-008`), **files in a bucket read as a table** (`-009`) and **SSH tunnels and client certificates** (`-010`) are their own stories.
- **A command on a declared host over SSH** is an automation step: it is specified with the other steps, in `as-developer/automations/actions/ssh.md`.
- **SQL Server and MongoDB** need client libraries the engine does not carry; they are not sources.

## US-TABLES-EXTERNAL-SOURCES: A Table Backed by an Outside PostgreSQL or MySQL Table

**As a** developer whose team's data already lives in its own PostgreSQL, MySQL or MariaDB database,
**I want to** declare a table of my app whose rows are an outside table's rows, read in place and written only where I say so, under my app's permissions,
**so that** the people of my app work on the real data, with the roles and rules I already declared, without a copy to keep in step and without handing anyone the database's password.

### Configuration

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
      columns: { email: email_address }
      write: [update]
      personalData: { userField: email, erasure: anonymise }
    fields:
      - { id: 1, name: customer_id, type: integer }
      - { id: 2, name: company, type: single-line-text }
      - { id: 3, name: email, type: email }
      - { id: 4, name: tier, type: single-select, options: [standard, gold] }
      - { id: 5, name: credit_limit, type: decimal }
    permissions:
      read: [admin, member]
      update: [admin]
      fields:
        - { field: credit_limit, read: [admin] }
    rowLevelPermissions:
      read:
        when: { field: tier, operator: neq, value: gold }
        exemptRoles: [admin]
```

### Behaviour

**Reading and writing in place.** A list, a record, a count, a filter, a sort and paging through the records API and through the page components that list or show a table's records are answered by a statement the engine builds from the declaration and runs on the outside database at once; a row inserted there a second ago is in the next answer. The record's id is its primary key's value. A field reads the column of its own name, or the one `columns` gives it. Writes need `write`: an update, a create or a delete the source does not declare is refused at validate when a permission grants it, and is never sent. Every value is bound as a parameter and every name is quoted; no caller sends SQL, a table name or a column name.

**Permissions are the app's.** The table's role permissions, field read and write rules and row rules apply exactly as on a table the app stores, and they are applied before any statement reaches the outside database: a caller the table does not admit gets `404` without a statement being sent, a record a row rule hides is `404`, and a field the caller may not read is absent from every row. Row rules and the caller's filters become the statement's `WHERE`, values bound; a rule the engine cannot express in the outside database's dialect is refused at validate. The outside database's own grants are a second fence, never the first.

**What an outside table does not have.** No engine columns (created and updated stamps, authors, deleted records, history, comments, attachments, AI fields, cell colours), no relationship, lookup, rollup or formula to or within it, no search index, no record triggers or table webhooks (the engine does not see changes made outside it), no live updates, no unique or index declarations (the outside database keeps its own constraints), no data-protection rules (no mask or block reaches a value read from or written to the outside database; masking there is a later story). Each is refused at validate, naming the table. A field type the outside column cannot hold (a select whose column is not text, a date whose column is not a date) stops the start, naming the table, the field and the column. The field types an outside table accepts are the plain ones: text, long text, email, URL, phone, integer, decimal, currency, percentage, checkbox, date, date and time, single select and JSON.

**Connecting.** The pool opens on the first request, from the address the outbound check judged, and only toward a host `SOVRIUM_EGRESS_ALLOW_HOSTS` names when it is set (`-042`, DEC-2254); TLS verifies the declared host's name (`verify-full`, the default). A server that offers no TLS is never used in clear text. `tls: { mode: disable }` is accepted only toward a host the operator lists in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`; for any other host the start stops, naming the connection. The credentials are environment variables of the server; the secret store, which only automation runs read, is not a source for them. In this version a table source reads PostgreSQL only: `sovrium validate` refuses a table whose source is a `mysql` connection, naming the table and the connection ("Table '<table>' reads its rows from connection '<connection>', a mysql connection: this version reads outside tables from PostgreSQL only.").

**When the outside database is down or slow.** An unreachable database does not stop the start: the app starts, the table answers `503` "source unavailable" to a caller the table admits (a caller it does not admit still gets `404`), and a check every 30 seconds brings the source back without a restart. A statement that runs past the operator's `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` (10 seconds when unset) is cancelled on the database and its connection discarded, and the caller gets the same `503`. The answer never carries the host, the port, the database, the user or the outside database's own message. The operator sees, in the server's log, the connection's name and the kind of failure (unreachable, refused address, TLS, sign-in refused, timed out, a missing column), and the console marks the source unavailable since that time.

**Where an outside table is reached.** The records API and the page components that list or show records serve an outside table, under the permissions above. Every other road that names a table does not, in this version, and says so instead of failing on the database: an automation `record` step, a form that adds rows to it or offers its rows as options, AI tools (an MCP table tool, an agent's tools or knowledge: an outside table is never an MCP tool, whoever connects), a webhook whose senders' keys live in it, an approval step's tables and a search index are each refused at validate, naming the table and the road. A code step or a tool that names a table only when it runs fails that step or call with a sentence naming the table ("table 'customers' reads its rows from an outside database, which this step cannot reach"), never the database's own text. Search leaves an outside table's rows out, since it has no index, and the console's tables overview names it as held in its connection rather than counting its rows.

**Mistakes in a request are the caller's.** A filter on a field or with an operator the table does not have, a value of the wrong type for its field (a text in a list of numbers, a number beyond what the column holds), a page or an offset beyond any count, and a sort the table does not allow are answered `400` before any statement leaves the engine. An id no row of the table can hold (a number beyond the key's column, a text where the key is a number, a broken percent-encoding) is answered `404`, in the order an own table answers it: a caller the table does not admit gets the `404` a table that does not exist gets. Only the source's own failures make it unavailable.

**Numbers stay exact.** Values are answered as a table the app stores answers them: a `decimal` as the exact text of its value, a `currency` and a `percentage` as numbers, an `integer` as a number, or as its exact digits when it lies beyond what a JSON number holds exactly (beyond 2^53). A value written back is the value read, never a rounded one.

**A refused write.** A write the outside database refuses on one of its own rules (a unique key, a value it does not accept) is answered `409 SOURCE_REFUSED_WRITE` when the caller reads the whole table; when a row rule hides rows from her, every such refusal is answered with the `404` of a write out of her reach, so a refusal never tells her that a row she may not read exists. The answer to a write she makes is the row as her read rule shows it.

**Limits.** A page of a list through the records API holds at most 100 rows, as on a table the app stores; the export and erasure read at most 1,000 rows per statement. A row is read within 1 MiB and a page within 64 MiB counted while the rows arrive, so the engine stops reading at the bound rather than after it; past it the read is refused as "source unavailable", `over limit` in the log. A request waits at most 5 seconds for a free connection of its source, then is answered "source unavailable" without the source being marked so; a request whose caller goes away cancels its statement on the database.

**Personal data.** A person's data export names every outside table she may read as held elsewhere, with its connection; a table she may not read and that holds nothing of her is not named. When the source declares `personalData`, the table is always named and the export also carries the rows whose `userField` holds her email address, matched without regard to capitals, and erasing her account deletes those rows (`erasure: delete`, which needs the `delete` write) or empties every mapped field but the primary key (`anonymise`, which needs `update`): each such column is set to nothing (SQL `NULL`), which a unique column, a check and a list of allowed values all accept, and the start is refused, naming the table and the column, when a mapped column does not accept an empty value. Columns the table does not map are left as they are. Erasure reads and erases her rows a page at a time until none is left; her account itself is erased only then. When the source cannot be reached, or refuses part of it, her account is kept, its erasure is recorded as waiting on that connection in the audit log (the connection and the kind of failure, never a value), and the next sweep tries again; an erasure still waiting thirty days after it was due is logged as an error once a day and recorded once as overdue in the audit log. Her export leaves out the fields her own field rules withhold from her reads, and an administrator's export of her keeps them, as on a table the app stores. Her export answers "source unavailable" while a source holding her rows cannot be reached, since an export without those rows would not be whole. Without the declaration, erasure leaves the outside rows to the database's operator, and `sovrium advise` names an outside table holding an email field with no declaration.

**Never logged.** Connection strings, passwords, statement parameters and row values never reach the log, a run, an error answer or a trace; a trace names the table and the operation.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-EXTERNAL-SOURCES-001          | A member lists an outside table's records and reads one: each row of the outside table is answered with its fields read from their columns, a renamed column under its field's name, and no table is created in the app's own database                                                                                                   | ✅     |
| API-TABLES-EXTERNAL-SOURCES-002          | A filter and a sort sent by the caller are answered from the outside table at once, so a row inserted in the outside database after the start is in the next filtered list, in order                                                                                                                                                     | ✅     |
| API-TABLES-EXTERNAL-SOURCES-003          | A role the table does not admit gets 404 for the list and for a record, a record the row rule hides is 404 to a member, and a field the member may not read is absent from every row she reads                                                                                                                                           | ✅     |
| API-TABLES-EXTERNAL-SOURCES-004          | An update on a source that declares updates is written to the outside row, and a delete the source does not declare is answered as a write the caller may not make and leaves the outside row in place                                                                                                                                   | ✅     |
| API-TABLES-EXTERNAL-SOURCES-005          | A source that cannot be reached at start does not stop the app: a caller the table admits gets 503 naming no host, port, database or outside message, and a caller it does not admit gets 404                                                                                                                                            | ✅     |
| API-TABLES-EXTERNAL-SOURCES-006          | A source that was unreachable at start is served once it becomes reachable, without a restart                                                                                                                                                                                                                                            | ✅     |
| API-TABLES-EXTERNAL-SOURCES-007          | When the outside database refuses a read, the caller gets 503 without the database's own message, and the server's log names the connection and the kind of failure but never the password                                                                                                                                               | ✅     |
| API-TABLES-EXTERNAL-SOURCES-008          | A declared field with no column in the outside table stops the start, naming the table, the field and the column                                                                                                                                                                                                                         | ✅     |
| API-TABLES-EXTERNAL-SOURCES-009          | A connection that requires TLS is never used in clear text: against a server that offers no TLS the table answers 503, and the log names TLS as the cause                                                                                                                                                                                | ✅     |
| API-TABLES-EXTERNAL-SOURCES-010          | A connection with TLS disabled toward a host the operator has not listed as private stops the start, naming the connection                                                                                                                                                                                                               | ✅     |
| API-TABLES-EXTERNAL-SOURCES-011          | With the private-network lift off, a source on a private address the operator has not listed answers 503 and the log names the refused address, and listing the host lets the same read through                                                                                                                                          | ✅     |
| API-TABLES-EXTERNAL-SOURCES-012          | A relationship to an outside table, a formula on one, a permission granting a write its source does not declare, and a source naming a connection that is not a database are each refused at validate, naming the table                                                                                                                  | ✅     |
| API-TABLES-EXTERNAL-SOURCES-013          | A person's data export names an outside table without a personal-data declaration as held elsewhere, and carries her rows of one that declares it                                                                                                                                                                                        | ✅     |
| API-TABLES-EXTERNAL-SOURCES-014          | Erasing a person's account deletes her rows from an outside table whose personal-data declaration says delete, and leaves every other row                                                                                                                                                                                                | ✅     |
| API-TABLES-EXTERNAL-SOURCES-015          | A connection that still sets its own `statementTimeoutMs` is refused at start, naming SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS, which bounds every outside statement instead                                                                                                                                                              | ✅     |
| API-TABLES-EXTERNAL-SOURCES-016          | Erasing an account whose address holds more rows of an outside table than one page deletes every one of them before the account itself is erased, and leaves every other row                                                                                                                                                             | ✅     |
| API-TABLES-EXTERNAL-SOURCES-017          | Anonymising a person's rows empties every mapped column but the primary key, so two people erased from a table whose address is unique both succeed, and an address written in other capitals over there is still found                                                                                                                  | ✅     |
| API-TABLES-EXTERNAL-SOURCES-018          | A mistake in the caller's own request (an unknown filter operator, a text value where the key is a number, a page beyond any count) is answered 400 and an id no row can hold 404, before any statement, and the source stays available                                                                                                  | ✅     |
| API-TABLES-EXTERNAL-SOURCES-019          | A record id that is a broken percent-encoding is answered 404, and to a member the table does not admit that 404 is the one a table that does not exist answers                                                                                                                                                                          | ✅     |
| API-TABLES-EXTERNAL-SOURCES-020          | A create the outside database refuses on the key of a row the caller's row rule hides answers the 404 of a write out of her reach, a key she can read answers 409, and a free key creates the row                                                                                                                                        | ✅     |
| API-TABLES-EXTERNAL-SOURCES-021          | A write to an outside table whose body is not declared as JSON is refused 415 without reaching the outside database, and a caller the table does not admit gets 404 instead                                                                                                                                                              | ✅     |
| API-TABLES-EXTERNAL-SOURCES-022          | An automation record step, a form and AI tools naming an outside table are each refused at validate, naming the table and saying its rows live in an outside database, while a page listing it is accepted                                                                                                                               | ✅     |
| API-TABLES-EXTERNAL-SOURCES-023          | A page table listing an outside table shows a member the rows her row rule lets her read, read in place, and none other                                                                                                                                                                                                                  | ✅     |
| API-TABLES-EXTERNAL-SOURCES-024          | An automation step naming an outside table only when it runs fails with a sentence naming the table, and its run keeps no word of the outside database's own error                                                                                                                                                                       | ✅     |
| API-TABLES-EXTERNAL-SOURCES-025          | A row larger than 1 MiB is answered 503 without the engine receiving it: the database sends far less than the row before the read stops                                                                                                                                                                                                  | ✅     |
| API-TABLES-EXTERNAL-SOURCES-026          | A read whose caller goes away is cancelled on the outside database at once, well before its statement timeout would end it                                                                                                                                                                                                               | ✅     |
| API-TABLES-EXTERNAL-SOURCES-027          | On an outside table keyed by a UUID column the app does not declare as a field, an id that cannot be a UUID is the records API's 404 and the source stays available, while the real key is served                                                                                                                                        | ✅     |
| API-TABLES-EXTERNAL-SOURCES-028          | A list request with a malformed filter from a caller the outside table does not admit is answered the 404 of a table that does not exist, body for body, while a caller it admits is told 400                                                                                                                                            | ✅     |
| API-TABLES-EXTERNAL-SOURCES-029          | A person's export carries her rows of an outside table that declares personal data even when her role may not read that table, without the fields her field rules withhold, while tables that hold nothing of her and that she may not read are not named                                                                                | ✅     |
| API-TABLES-EXTERNAL-SOURCES-030          | A mapped column that cannot be emptied by anonymise, and a stored table that now names an outside source, each stop the start with the refusal alone, never printed as a crash to report                                                                                                                                                 | ✅     |
| API-TABLES-EXTERNAL-SOURCES-031          | A page showing one record of an outside table finds it by the URL segment its param names, whatever that segment is called, and answers 404 for a row the visitor's row rule hides                                                                                                                                                       | ✅     |
| API-TABLES-EXTERNAL-SOURCES-032          | A person's export carries no row of an outside table matched by an address her account has not proven: a table she may not read is not named, one she may read is named saying the rows are withheld, and once she proves the address her rows are carried                                                                               | ✅     |
| API-TABLES-EXTERNAL-SOURCES-033          | Erasing an account whose address was never proven erases the account and no row of an outside table, and the audit log records that those rows were left and why, while a proven address's rows are erased by the same sweep                                                                                                             | ✅     |
| API-TABLES-EXTERNAL-SOURCES-034          | The operator's `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` bounds every statement on an outside database: a read past it answers 503 within the bound, and no statement of it is left running                                                                                                                                              | ✅     |
| API-TABLES-EXTERNAL-SOURCES-035          | A data-protection rule on an outside table, a mask or a block, is refused at validate, naming the table and saying its rows live in an outside database, while the same kind of rule on a table the app stores is accepted                                                                                                               | ✅     |
| API-TABLES-EXTERNAL-SOURCES-036          | A create on an outside table that carries a field its writer may not read is answered exactly as one carrying a field the table does not have, and the hidden value is never written                                                                                                                                                     | ✅     |
| API-TABLES-EXTERNAL-SOURCES-037          | A list of an outside table holds the records list bounds, refusing more than 100 conditions, groups more than 3 levels deep or more than 10 sort keys with 400 naming the limit, after the table answers its 404 to a caller it does not admit                                                                                           | ✅     |
| API-TABLES-EXTERNAL-SOURCES-038          | An account erased at once, by its mailed link or by an administrator, takes its outside rows with it: while the source is away the erasure is refused with `503`, says that the account was not erased and to ask again, and leaves the account; an address never proven leaves the rows and an entry in the audit log, on both dialects | ✅     |
| API-TABLES-EXTERNAL-SOURCES-039          | An erasure whose date passes while the account is the only owner of an open organisation, or the last administrator, leaves the account and its rows of an outside table; the audit log says why, with the organisation's id alone, and the server's warning names it; the first sweep after somebody else holds the place erases both   | ✅     |
| API-TABLES-EXTERNAL-SOURCES-040          | An erasure at once slower than its request, by an administrator or by the mailed link, is answered `504` or `503` before its end, in words that tell no outcome, and goes on: the account goes with its outside rows, asking again meanwhile or afterwards is safe, and the audit log tells it once                                      | ✅     |
| API-TABLES-EXTERNAL-SOURCES-041          | An outside table without row rules opens each verb to the role of an account and to a group; a role held on one record of another table opens none, as on a table of the app's own                                                                                                                                                       | ✅     |
| API-TABLES-EXTERNAL-SOURCES-042          | With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, the app starts with an outside database on a host the list does not name; its tables answer 503, the database sees no connection, and listing the host lets the same read through                                                                                                                 | ✅     |
| API-TABLES-EXTERNAL-SOURCES-REGRESSION   | A team works on its customers where they live: members list and filter them under their row rule, an admin raises a credit limit, and every door answers before the outside database is asked                                                                                                                                            | ✅     |
| API-TABLES-EXTERNAL-SOURCES-REGRESSION-2 | A person's rows in the operations database follow her export and her erasure, and the app rides out the database going away and coming back without ever giving up TLS or its private-network guard                                                                                                                                      | ✅     |

### Unit contracts (E2E cannot reach them)

- **The brand.** The source port takes an authorised query that only the permission compiler constructs; a test shows a hand-built query does not type-check against the port, and the census of row-level doors lists the outside table's doors.
- **The dialect writers.** For PostgreSQL and for MySQL: every name passes through the identifier quoting, every value is a parameter (a corpus of names and values holding quotes, backticks, `;`, comments and NUL comes out quoted or bound, never spliced); keyset paging is a row comparison on PostgreSQL and the expanded `OR` form on MySQL and MariaDB; a filter operator a dialect cannot express is refused at validate, naming the table and the field.
- **The pool.** One pool per connection, opened on first use, closed on shutdown, rebuilt on a reload only when that connection's declaration changed, and rebuilt (resolving and judging the host again) when it is recycled; statements in flight finish on the old pool.
- **Timeouts.** The statement bound is set per transaction (`SET LOCAL statement_timeout` on PostgreSQL, `SET STATEMENT max_statement_time` on MariaDB, `max_execution_time` on MySQL, which bounds reads only); a write on MySQL is bounded by the engine's own aborting timeout, which cancels the statement and closes its connection rather than returning it to the pool.
- **Errors.** Every outside failure maps at the port to unavailable, timed out or refused; the outside message travels only as the logged cause, and the error answer is built without it.
- **The socket judge.** The pool dials the address the outbound check returned and passes the declared host as the TLS server name; the census of socket dials counts the source adapter.
- **One client per pool.** Concurrent requests that find the pool's client due for rebuilding build one client between them and share it; a retired client finishes its statements in flight and never fails a reservation made while it was retired, so retiring never marks the source unavailable.
- **Bounded waiting and cancelling.** A request waits at most 5 seconds for a connection, then is answered "source unavailable" without marking the source; at most 5 statements of one source run at once (its pool holds 5 connections, an engine constant, one idle for 30 s closed) and at most 20 requests wait for them, the rest answered "source unavailable" at once; a request whose caller is gone cancels its statement on the database and discards the connection.
- **Reading within the bounds.** Rows are counted as they arrive: a row over 1 MiB or a page past 64 MiB stops the read there and discards the connection, so memory never holds more than the bound.
- **Exact numbers.** A `numeric` or `bigint` value is read as text: a `decimal` field answers that text, an `integer` field answers a number within ±(2^53 − 1) and its exact digits beyond; a value written back is bound as the text it was read as. (`src/infrastructure/connections/sql-source/outside-columns.test.ts`.)
- **The compiler judges the request.** An unknown operator, a value of the wrong type for its field (a member of an `in` list included), an id that cannot be the key's type, and a page or offset beyond the bound are refused by the permission compiler before any statement, as a request error; the port is never called, so the source is never marked unavailable by a caller.
- **Failure kinds.** A certificate the declared authority does not sign is classified `tls`, not a refused statement; a refused write is logged as "the source refused a <operation> on <table> (<constraint kind>)", naming no value.
- **Anonymise.** The update an `anonymise` erasure sends sets every mapped column but the primary key to `NULL`; at start, a mapped column whose `is_nullable` is `NO` refuses the start naming the table and the column. Her rows are matched with `lower(column) = lower($1)`.
- **Erasure is complete or kept.** The erasure loops a page of 1,000 at a time until no row matches; any failure keeps the account and records the deferral, and success is reported only when no row matches.

### Implementation References

- **Schema**: `src/domain/models/app/tables/source.ts` (`TableSourceSchema`), wired as `source` in `src/domain/models/app/tables/table.ts`; `src/domain/models/app/connections/sql-source.ts` (`PostgresPropsSchema`, `MysqlPropsSchema`); the config refusals belong in a validation file beside the table schema
- **Wire**: the account export gains a list of tables held elsewhere, in `src/domain/models/api/auth/account/account.ts`
- **Architecture**: ADR-064 (the table-source port, the dialect writers, the scoped pool, the judged address)
- **Harness**: the specs use a second schema of the harness's PostgreSQL with its own least-privileged role; an outside PostgreSQL with TLS, a MySQL and a MariaDB container are ADR-064 D7
- **Decision**: DEC-1538, Amendments A1 to A9
- **Wire**: outside records answer through `src/domain/models/api/tables/records.ts` (`listOutsideRecordsResponseSchema`, `outsideRecordSchema`); the error envelope declares `SOURCE_UNAVAILABLE` and `SOURCE_REFUSED_WRITE`
- **E2E Spec**: `specs/tables/external-sources.spec.ts`

### What an operator should know

- Give the source a database user granted only the mapped tables, and only the writes the source declares. A read can still have effects through functions the user may call (reading a server file, advancing a sequence, opening a link to another database): the user's grants are the fence there.
- On MySQL a write has no server-side time bound; the engine's own timeout cancels it.
- An outside table keeps no history: a delete through the app is the database's delete.
- The app does not see changes made in the outside database by others until the next read; nothing updates live.
- An outside table is served by the records API and by the page components that list or show records. An automation step, a form, AI tools and search do not reach it in this version, and `sovrium validate` says so, naming the table.
- `anonymise` empties every mapped column but the primary key; the outside table must accept an empty value in each of them. Columns the table does not map are the database operator's to handle.
- A `decimal` is answered as exact text, as on every table; an `integer` beyond 2^53 is answered as its exact digits.
- An index on `lower(<email column>)` keeps a person's export and erasure fast: her rows are matched without regard to capitals.

## Deferred stories

The first story takes the suffix `-001` when the second is written.

- `US-TABLES-EXTERNAL-SOURCES-002`: declared statements in a connection, and a query step running them
- `US-TABLES-EXTERNAL-SOURCES-003`: a declared statement as a page data source, cached per role
- `US-TABLES-EXTERNAL-SOURCES-004`: GraphQL connections with declared operations
- `US-TABLES-EXTERNAL-SOURCES-005`: reserved; the command over SSH is `US-AUTOMATIONS-ACTIONS-SSH`
- `US-TABLES-EXTERNAL-SOURCES-006`: the team's own process and streamed answers
- `US-TABLES-EXTERNAL-SOURCES-007`: outside message queues
- `US-TABLES-EXTERNAL-SOURCES-008`: one view over several sources
- `US-TABLES-EXTERNAL-SOURCES-009`: files in a bucket read as a table
- `US-TABLES-EXTERNAL-SOURCES-010`: SSH tunnels and TLS options for a database connection
- `US-TABLES-EXTERNAL-SOURCES-011`: data-protection rules on an outside table, masking every value it reads and rewriting a condition on a masked field into its outside statement

---

## Coverage Summary

| User Story                 | Title                                                  | Spec Count             | Status  |
| -------------------------- | ------------------------------------------------------ | ---------------------- | ------- |
| US-TABLES-EXTERNAL-SOURCES | A Table Backed by an Outside PostgreSQL or MySQL Table | 42                     | Partial |
| **Total**                  |                                                        | **42 + 2 regressions** |         |
