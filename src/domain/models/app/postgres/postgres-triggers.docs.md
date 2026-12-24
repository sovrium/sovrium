# Database Triggers

> A PL/pgSQL function the database runs before or after every insert or update of a table's records, to clean a value or refuse the write.

Use when the person asks: "always store emails in lower case, whatever writes them", "refuse a record in the database itself", "run a check on every write, even direct SQL".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - { id: 1, name: contacts, fields: [{ id: 1, name: email, type: email }] }
postgres:
  functions:
    - name: normalise_contact
      returns: trigger
      language: plpgsql
      body: BEGIN NEW.email := lower(trim(NEW.email)); RETURN NEW; END
  triggers:
    - name: contacts_normalise
      table: contacts
      timing: before # or after
      events: [insert, update]
      function: normalise_contact
```

The function gets `NEW` (and `OLD` on an update). A `before` trigger returns the record to store and may change it. `RAISE EXCEPTION` refuses the write with `400` and your message, up to 500 characters. To refuse a write on any engine, use a table rule; to write another table or call out after a write, use an automation.

## Constraints on when it fires

- On every write: the API, forms, imports, automations, seeds and direct SQL. A move to the trash is an update, with `NEW.deleted_at` set.
- A permanent delete cannot be stopped, and Sovrium's own upkeep (erasure, purge, migration, restore) fires no trigger.
- An `after` trigger sees the record as stored and can refuse the write, but its changes to `NEW` are dropped. A `before` trigger runs before Sovrium's own logic, so formulas use what it stored.
- Running longer than `DATABASE_STATEMENT_TIMEOUT_MS` stops it with its write.

## Constraints on what it may do

- It reads or writes no table but its record: it runs as a role that can touch none.
- A session setting, a temporary table or a large object left behind refuses the write. Keep values in function variables. A setting whose name starts with `sovrium.` is refused.
- Hold no session advisory lock past a refused write: use `pg_advisory_xact_lock`, which ends with the write.
- Any failure other than your `RAISE` answers `500`. The records API's log names the trigger and error code only; a write made another way, or a trace sent to `OTEL_EXPORTER_OTLP_ENDPOINT`, can carry the database's message.

## Constraints on a declaration

- Refused: `delete` or `truncate` events, an undeclared table or one in another database, a name starting with `sovrium`; a function that is undeclared, does not return `trigger`, is in `sql`, takes arguments or has a `call`. Leave `volatility` out or write `volatile`.
- At start, a trigger role that can write a table or create objects stops it. On PostgreSQL 14, or a database upgraded from it, run `REVOKE CREATE ON SCHEMA public FROM PUBLIC` first.
- A field a trigger names that a later start removes is not caught: each write fails until you change the body.
- A trigger dropped, disabled or changed by hand is put back at the next start.

## Prove it live

`POST /api/tables/contacts/records` with `{ "fields": { "email": " Ana@Example.COM " } }` stores `ana@example.com`.
