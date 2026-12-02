# Database Functions & Triggers

> Declare PostgreSQL functions your app calls over HTTP, triggers that run on every write, and the secrets they read, in the `postgres` block.

`postgres.functions` declares database functions in SQL or PL/pgSQL. `call` lets the roles it names call one over HTTP. Sovrium creates them at each start and removes the ones you delete.

```yaml
postgres:
  functions:
    - name: customer_revenue
      arguments:
        - { name: customer, type: integer }
      returns: numeric
      language: sql
      body: SELECT coalesce(sum(amount), 0) FROM orders WHERE customer_id = customer
      call: [admin, member] # or authenticated, for every role
```

`body` is what follows `AS` in `CREATE FUNCTION`. `volatility` defaults to `stable`.

## Calling a function

```bash
curl -X POST -H "x-api-key: $SOVRIUM_API_KEY" -H 'Content-Type: application/json' \
  -d '{"customer": 42}' http://localhost:3000/api/database-functions/customer_revenue
```

It answers `{ "result": … }`, or `{ "rows": […], "truncated": false }` with at most 1,000 rows. Arguments are passed as values, never as SQL: a JSON array for an array type, any JSON for `json`, `null` as `NULL`.

A call only reads, for at most 5 seconds, on its own connection, so nothing it sets reaches another request. It runs with the caller's role's reach: through views, the tables and fields that role reads in full and the records it would list, never a write-only field, the trash or Sovrium's own tables.

:::details What a call answers when it fails

- `404`: a role not in `call`, or a function with no `call`. Other functions can still call it.
- `400`: an argument its type refuses (named), a body over 64 KiB, a read outside the role's reach, or a sentence your function raises with `RAISE EXCEPTION`, as written.
- `500`: any other failure in the body, naming neither argument nor SQL.
- `503` with `Retry-After: 1`: calls already hold half the connection pool (`DATABASE_POOL_MAX`).

:::

:::details When a function is refused

- A name PostgreSQL reserves (`select`, `order`, `user`) or starting with `sovrium`.
- `call` on a `volatile` function, a role the app does not declare, a function returning `void`.
- A function returning `trigger` that no trigger runs, or one a trigger runs declared `stable` or `immutable`.
- At start, a function the database refuses, or one blocked by another session's lock for 10 seconds, stops the start, naming it. A failed reload keeps the running config.
- The role `DATABASE_URL` connects with needs `CREATEROLE`.

A function changed by hand in the database is put back at the next start.

:::

## Triggers

`triggers` runs a `plpgsql` function before or after a record is inserted or updated. It gets `NEW` (and `OLD` on an update). A `before` trigger returns the record to store and may change it. `RAISE EXCEPTION` refuses the write with `400` and your message, up to 500 characters.

```yaml
tables:
  - id: 1
    name: contacts
    fields:
      - { id: 1, name: email, type: email }
postgres:
  functions:
    - name: normalise_contact
      returns: trigger
      language: plpgsql
      body: BEGIN NEW.email := lower(trim(NEW.email)); RETURN NEW; END
  triggers:
    - name: contacts_normalise
      table: contacts
      timing: before
      events: [insert, update]
      function: normalise_contact
```

A trigger fires on every write: the API, forms, imports, automations, seeds and direct SQL. A move to the trash is an update, with `NEW.deleted_at` set. A permanent delete cannot be stopped, and Sovrium's own upkeep (erasure, purge, migration, restore) fires no trigger.

:::details What a trigger may not do

- Change the stored record from an `after` trigger: it sees the record as stored and can refuse the write, but its changes to `NEW` are dropped. A `before` trigger runs before Sovrium's own logic, so formulas use what it stored.
- Run longer than `DATABASE_STATEMENT_TIMEOUT_MS`: it is stopped with its write.

- Read or write any table but its record. It runs as a role that can touch none.
- Leave something behind: a session setting, a temporary table or a large object refuses the write. Keep values in function variables.
- Set a setting whose name starts with `sovrium.`.
- Hold a session advisory lock past a refused write. Use `pg_advisory_xact_lock`, which ends with the write.
- Any failure other than your `RAISE` answers `500`. The records API's log names the trigger and error code only; a write made another way, or a trace sent to `OTEL_EXPORTER_OTLP_ENDPOINT`, can carry the database's message.

:::

:::details When a trigger is refused

- `delete` or `truncate` events, an undeclared table or one in another database, or a name starting with `sovrium`.
- A function that is undeclared, does not return `trigger`, is in `sql`, takes arguments or has a `call`. Leave `volatility` out or write `volatile`.
- At start, a trigger role that can write a table or create objects. On PostgreSQL 14, or a database upgraded from it, run `REVOKE CREATE ON SCHEMA public FROM PUBLIC` first.
- A field a trigger names that a later start removes is not caught: each write fails until you change the body.

A trigger dropped, disabled or changed by hand is put back at the next start.

:::

To refuse a write on any engine, use a table rule. To write another table or call out after a write, use an automation.

## Secrets

`secrets` hands a credential to your functions without writing it into SQL. A function reads it with `current_setting('sovrium_secret.<name>')`.

```yaml
env:
  - key: DELIVERY_SIGNING_KEY
    fromStore: shipping/partner#signingKey
postgres:
  extensions:
    - name: pgcrypto
  functions:
    - name: sign_delivery
      arguments:
        - { name: payload, type: text }
      returns: text
      language: sql
      body: SELECT encode(hmac(payload, current_setting('sovrium_secret.delivery_key'), 'sha256'), 'hex')
      call: [member]
  secrets:
    - name: delivery_key
      env: DELIVERY_SIGNING_KEY
      roles: [member] # or authenticated
```

The value reaches each call in its own transaction and is never stored in the database. Another role reads an empty string. Return what you compute from it, such as a signature, never the secret.

:::details Handing a secret to triggers, and when a new value arrives

- `triggers: true` also hands it to triggers, for records API writes by a listed role. Every other write reads nothing, so read it as `coalesce(current_setting('sovrium_secret.<name>', true), '')` and treat empty as no key. A value a trigger stores lands in every backup.
- A store value changes after `SECRETS_CACHE_SECONDS`, an environment value after a restart. A removed secret reads `NULL` after the next start.
- A store that cannot answer refuses the call with `500`.

:::

:::details When a secret is refused, or could leak

- `sovrium validate` refuses an `env` variable that is undeclared or may be unset, one Sovrium uses itself (`DATABASE_URL`, `AUTH_SECRET`, `VAULT_TOKEN`, a storage or AWS key, any `SOVRIUM_` variable), a role the app does not declare or no `call` names (unless `triggers: true`), and `triggers: true` with no trigger declared.
- With `log_statement = all`, PostgreSQL logs values: set `log_parameter_max_length = 0`, and never `RAISE NOTICE` a value.
- A trace sent to `OTEL_EXPORTER_OTLP_ENDPOINT` can carry the database's message for a failed call. Write no function that fails on the value.

:::

## Dropping a database

The roles Sovrium creates belong to the server, not the database. Before dropping a database an app used, stop the app, list them, and `DROP ROLE` each:

```sql
SELECT rolname FROM pg_roles WHERE shobj_description(oid, 'pg_authid') LIKE 'Sovrium: % in the database "<database>"'
```

## Related reading

- **PostgreSQL Objects**: extensions, types, column types and access methods.
- **Endpoint Reference**: `POST /api/database-functions/{name}` among the other routes.
