# Upgrade from 0.52: PostgreSQL

> What to repair by hand after Sovrium 0.51 or 0.52 on PostgreSQL: a table that refuses new records, records without their number, a field left as text.

Use when the person asks: "some invoices have no number", "nobody can add a record since I removed a field", "the start stops on an invalid value for integer".

## Operation

No operation ships for this yet. An app on SQLite skips this page. Update to 0.53, then take a copy before any repair:

```bash
sovrium backup app.yaml
```

## Upgrading from 0.52: a table that refuses records

- **Where 0.52 removed a text formula, every new record and every change is refused** (`record "new" has no field "badge"`). Where it removed an autonumber, every change is.
- A plain start of 0.53 does not repair the table. The first start after any edit under `tables` does, on another table too: give one a `description`, then start.

## Upgrading from 0.52: records without their number

0.51 and 0.52 could save a record without its `autonumber`, in a table that also has a computed field. 0.53 numbers new records from its first start; those already saved stay empty, and an ordinary `UPDATE` leaves them so.

Stop the app and run this once as its database user, before anyone adds a record: the numbers follow the highest one given. Here the table is `orders` and the field `number`.

```sql
BEGIN;
ALTER TABLE orders_base DISABLE TRIGGER trigger_orders_base_autonumber_immutable;
ALTER TABLE orders_base DISABLE TRIGGER a_trigger_orders_base_updated_at;
WITH unnumbered AS MATERIALIZED (
  SELECT id FROM orders_base WHERE number IS NULL ORDER BY id
), numbered AS MATERIALIZED (
  SELECT id, nextval(pg_get_serial_sequence('orders_base', 'number')) AS next FROM unnumbered
)
UPDATE orders_base SET number = numbered.next FROM numbered WHERE orders_base.id = numbered.id;
ALTER TABLE orders_base ENABLE TRIGGER trigger_orders_base_autonumber_immutable;
ALTER TABLE orders_base ENABLE TRIGGER a_trigger_orders_base_updated_at;
COMMIT;
```

- A table with no lookup, rollup or count today is `orders`, not `orders_base`: drop `_base` everywhere.
- With text or uuid ids, write `ORDER BY created_at`.
- Records in the trash get a number too.

## Upgrading from 0.52: a field left as text

Where one edit in 0.52 renamed a field and gave it another type, its values stayed text. The start passes, then the next edit of the table can stop with `invalid input syntax for type integer: "soon"`, with `allowDestructive: true` too. Set the earlier type back, start, then change the type with `allowDestructive: true`; or empty that value first.

## Upgrading from 0.52: row-level security set by hand

Where a policy you wrote applies to the app's own database user, as `FORCE ROW LEVEL SECURITY` makes it, a start that would copy the table, remove one of its fields or drop it stops with nothing changed. Its message gives the commands to run, in order: **Schema Migrations**.

## Prove it live

Add a record and change another: both are saved. `SELECT count(*) FROM orders_base WHERE number IS NULL` answers 0.
