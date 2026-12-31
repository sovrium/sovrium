# Database Functions

> **Feature Area**: Tables — PostgreSQL objects (database functions called over HTTP)
> **Schema**: `src/domain/models/app/postgres/index.ts`
> **Parent story**: [`../table-advanced.md`](../table-advanced.md) (`US-TABLES-TABLE-ADVANCED`, which holds the rest of the `postgres` block)

---

## US-TABLES-TABLE-ADVANCED-DATABASE-FUNCTIONS: Database Functions Called Over HTTP

**As a** developer,
**I want to** declare database functions in SQL or PL/pgSQL in the `postgres` block and let the roles I name call them over HTTP,
**so that** a computation the database does best (a total, a ranking, a search over several tables) is one request for the front end, without opening a path around the rules that decide who reads which rows and fields.

### Configuration

```yaml
postgres:
  functions:
    - name: customer_revenue
      arguments:
        - { name: customer, type: integer }
      returns: numeric
      language: sql
      body: SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer
      call: [admin, member]
    - name: top_customers
      arguments:
        - { name: max_rows, type: integer }
      returns:
        table:
          - { name: customer, type: text }
          - { name: revenue, type: numeric }
      language: plpgsql
      volatility: stable
      body: |
        BEGIN
          RETURN QUERY
            SELECT c.name, sum(o.amount)
              FROM orders o JOIN customers c ON c.id = o.customer_id
             GROUP BY c.name ORDER BY 2 DESC LIMIT max_rows;
        END
      call: authenticated
```

A caller holding one of the roles in `call` sends `POST /api/database-functions/customer_revenue` with `{ "customer": 1 }` and receives `{ "result": 200 }`; a function returning rows answers `{ "rows": [...], "truncated": false }`.

The function runs with the reach of the caller's role and nothing more: the tables that role reads in full (no row rule binds it), the fields its field rules admit, write-only fields never, the records it would list (not those in the trash), and none of the engine's own tables. A caller whose role is not in `call`, or a function that does not exist, gets the same `404`.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                        | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-DATABASE-FUNCTIONS-001 | An app declaring a database function is refused on SQLite by `sovrium validate` and by a start, with the sentence of the `postgres` block, before any table is created                                                                                                                           | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-002 | A declared function is created at boot and a role named in `call` calls it over HTTP by its argument names, receiving one value under `result`, or rows under `rows`, at most 1,000 of them with `truncated` saying whether more were left out                                                   | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-003 | A signed-in caller whose role is not in `call` gets the same 404 as for a function that does not exist, a visitor gets 401, and an argument that is missing, unknown or refused by its type is answered 400 naming it                                                                            | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-004 | A function reads only what the caller's role reads in full: a member whose table read is bound by a row rule, or whose field rules hide a field, gets a 400 and no row from a function reading them, an admin gets the rows, a write-only field and a record in the trash are read by nobody     | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-005 | A function reaching the engine's own tables reads nothing, for an admin too, and a function trying to write is refused by the database and stores nothing                                                                                                                                        | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-006 | `sovrium validate` refuses `call` on a volatile function, a role `call` names that the app does not declare, and a function returning a trigger or nothing, each with a sentence naming the function                                                                                             | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-007 | `sovrium validate` refuses a function name holding a quote or a dot, a word PostgreSQL reserves, and a name longer than 63 characters, while a 63-character name validates                                                                                                                       | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-008 | A function body that closes its own quoting to run a second statement stops the start, naming the function, and the second statement never runs, nor does any table of the app get created                                                                                                       | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-009 | Across restarts on one database, a changed body is called as changed, a changed argument list is called with the new arguments only, and a removed function, its database role and its schema are gone, while the app's rows stay                                                                | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-010 | A second start of an unchanged app leaves its functions as they were, a function changed in the database by hand is put back at the next start with a line saying so, and an object made by hand in a function schema stops the start, naming it                                                 | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-011 | A function the database refuses to create stops the start, naming the function, and leaves the database as the previous start left it: its functions answering as before and its rows unchanged                                                                                                  | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-012 | A call that runs longer than 5 seconds is stopped and answered 504 naming the function, and the next call is answered normally                                                                                                                                                                   | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-013 | A member's function reaches no table her role does not read in full, not the base table behind her view, not a table a row rule hides from her, and not a second statement in an argument, each refused with one sentence naming neither table nor SQL, while an admin reads the table she reads | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-014 | A function reads none of the engine's own tables, sessions, accounts, users, the activity log, file metadata, the run ledger or the engine's records, for an admin too, whether the name comes as written or as quoted identifiers, while its own context answers                                | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-015 | The information schema shows a member's function only the views of the tables she reads in full, and the catalogue gives it the names PostgreSQL shows every role but no statement of another session and no role it belongs to                                                                  | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-016 | A function body that sets its role back, resets it, sets the session authorization, sets the role through set_config or moves its search path reads nothing more, and the next call and the engine's own connection are as before                                                                | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-017 | A declared function called from a member's function runs under her reach, whether its own call names only admins or no role at all, and an admin's function is a function that does not exist for her                                                                                            | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-018 | A function body cannot read a server file, list its directory, import a file, open another database, run a program or end other sessions, each refused naming none of them, and the server and its connections still answer                                                                      | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-019 | A stable function that updates, deletes, inserts, creates a table, drops a view, draws a sequence number or notifies is refused as a write, so is one calling a volatile function that writes, and the orders and their next id are unchanged                                                    | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-020 | An advisory lock or a temporary table a function takes during a call does not outlive the call on any connection                                                                                                                                                                                 | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-021 | An answer over 5 MiB is refused with a sentence naming the bound, and none of it comes back                                                                                                                                                                                                      | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-022 | A query that never ends is stopped at 5 seconds and answered 504, and the server answers another request while it runs                                                                                                                                                                           | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-023 | A function's raised sentence reaches the caller as the operator wrote it, without its detail, its hint or where it was raised, and a failure on a value in a body is the internal-error answer naming no argument and no SQL                                                                     | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-024 | Arguments are bound as values: a text holding quotes and a semicolon, an array, a JSON object and a null come back as they were and nothing runs, a body over 64 KiB is refused with its bound, and a wrong type names the argument                                                              | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-025 | An admin's function, a function no role calls, an unknown name and a name no function could take answer one 404 byte for byte, and an API key calls as the role of the person who made it                                                                                                        | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-026 | A role removed from call by a restart is refused at once with the 404 of a missing function, and its database role and schema are dropped while those of the roles still named stay                                                                                                              | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-027 | A change of a table's read rule reaches the functions at the next start without any change to the postgres block: a member whose read is removed gets nothing from a function reading it                                                                                                         | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-028 | A view made by hand in a function schema is removed at the next start, and a function role given by hand a read of the engine's tables stops the start, naming the role and what it can read                                                                                                     | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-029 | Two databases on one server running the same app get function roles of their own, and starting the second leaves the first one's roles                                                                                                                                                           | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-030 | A database role that cannot create roles stops the start of an app whose functions roles call, with the sentence saying what it needs, while the same app with no call starts                                                                                                                    | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-031 | A custom role that reads a table in full reaches it through a function, while a group that admits a member to the same table through the records API admits her function to nothing                                                                                                              | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-032 | A call spends no write of the caller's budget, and calls are limited by a budget the size of the read budget, answered 429 past it                                                                                                                                                               | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-033 | On a public deployment a call carrying the session cookie from another site is refused 403 before the function runs, as every cookie-bearing write is, while the app's own call answers                                                                                                          | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-034 | A call counts the statements it runs on its own connection in the request's query cost, as every request's statements are counted                                                                                                                                                                | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-035 | Calls hold at most half the connections the app serves requests with, so a burst of slow calls never starves the records API, and a call past that bound is refused 503 at once, saying to retry                                                                                                 | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-036 | A setting a function changes for its session during a call that answers, the engine's write marker and requester setting included, is not what another caller's next call reads, on that connection or any other                                                                                 | ✅     |
| APP-TABLES-DATABASE-FUNCTIONS-037 | A setting a function changes for its session during a call refused by its raised sentence, or stopped at 5 seconds, is not what another caller's next call reads, on that connection or any other                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/postgres/functions/function.ts` (the shape), read under `postgres.functions` by `src/domain/models/app/postgres/postgres.ts`
- **Specs**: `specs/tables/table-advanced/database-functions.spec.ts`
- **Inspiration**: Supabase's database functions and their `rpc()` call through the auto-generated REST API, where a function runs as its caller (`security invoker`) under the caller's row-level security; PostgreSQL's own `CREATE FUNCTION`, `SECURITY DEFINER` with a fixed `search_path`, and role-based grants
- **Out of scope**: visitors and writing functions over HTTP

---

## Coverage Summary

| User Story                                  | Title                               | Spec Count | Status   |
| ------------------------------------------- | ----------------------------------- | ---------- | -------- |
| US-TABLES-TABLE-ADVANCED-DATABASE-FUNCTIONS | Database Functions Called Over HTTP | 37         | Complete |
| **Total**                                   |                                     | **37**     |          |
