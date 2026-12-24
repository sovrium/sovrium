# Database Functions & Triggers

> Declare a PostgreSQL function in SQL or PL/pgSQL in the `postgres` block, and let the roles you name call it over HTTP.

Use when the person asks: "compute a customer's revenue in the database", "expose a SQL query as an endpoint", "call a Postgres function from my app".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - id: 1
    name: orders
    fields: [{ id: 1, name: customer_id, type: integer }, { id: 2, name: amount, type: decimal }]
postgres:
  functions:
    - name: customer_revenue
      arguments: [{ name: customer, type: integer }]
      returns: numeric
      language: sql # or plpgsql
      body: SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer
      call: [member] # or authenticated, for every role
```

`postgres.functions` declares them; `body` is what follows `AS` in `CREATE FUNCTION`. Sovrium creates functions at each start and removes the ones you delete. `volatility` defaults to `stable`. `triggers` have their own page, **Database Triggers**, and `secrets` **Database Function Secrets**.

## Constraints on a call

- `POST /api/database-functions/{name}` answers `{ "result": … }`, or `{ "rows": […], "truncated": false }` with at most 1,000 rows. Arguments are passed as values, never as SQL: a JSON array for an array type, any JSON for `json`, `null` as `NULL`.
- A call only reads, for at most 5 seconds, on its own connection, so nothing it sets reaches another request.
- It runs with the caller's role's reach: through views, the tables and fields that role reads in full and the records it would list, never a write-only field, the trash or Sovrium's own tables.
- `404`: a role not in `call`, or a function with no `call`. Other functions can still call it.
- `400`: an argument its type refuses (named), a body over 64 KiB, a read outside the role's reach, or a sentence your function raises with `RAISE EXCEPTION`, as written.
- `500`: any other failure in the body, naming neither argument nor SQL. `503` with `Retry-After: 1`: calls already hold half the connection pool (`DATABASE_POOL_MAX`).

## Constraints on a declaration

- Refused: a name PostgreSQL reserves (`select`, `order`, `user`) or starting with `sovrium`; `call` on a `volatile` function, a role the app does not declare, a function returning `void`; a function returning `trigger` that no trigger runs, or one a trigger runs declared `stable` or `immutable`.
- At start, a function the database refuses, or one blocked by another session's lock for 10 seconds, stops the start, naming it. A failed reload keeps the running config.
- The role `DATABASE_URL` connects with needs `CREATEROLE`. A function changed by hand in the database is put back at the next start.
- The roles Sovrium creates belong to the server, not the database. Before dropping a database an app used, stop the app and `DROP ROLE` each one `SELECT rolname FROM pg_roles WHERE shobj_description(oid, 'pg_authid') LIKE 'Sovrium: % in the database "<database>"'` lists.

## Prove it live

```bash
curl -X POST -H "x-api-key: $SOVRIUM_API_KEY" -H 'Content-Type: application/json' \
  -d '{"customer": 42}' http://localhost:3000/api/database-functions/customer_revenue
```

It answers `{ "result": … }` with customer 42's total; a viewer's key gets `404`.
