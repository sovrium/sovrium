# Materialized views

> Views that store their rows on PostgreSQL, recomputed by the migrations that change them, on a schedule, or on demand, without blocking readers once they name their key.

A `query` view with `materialized: true` stores its rows, so a heavy aggregation reads fast. The rows stay as old as their last recompute.

```yaml
views:
  - id: revenue_by_customer
    name: Revenue by customer
    query: >
      SELECT c.id AS customer_id, c.name AS customer, SUM(o.amount) AS revenue
      FROM orders o JOIN customers c ON c.id = o.customer_id
      GROUP BY c.id, c.name
    materialized: true
    refresh:
      schedule: '0 * * * *'
      key: [customer_id]
```

Like every view written as a query, the app serves none of its rows. They are for your own SQL clients (see [SQL mode](/en/docs/table-views)).

## When the rows are recomputed

Three things recompute it:

- A migration that changes the view, or a table it reads.
- `refresh.schedule` is a cron expression, read like a cron trigger's, in the operator timezone.
- `sovrium refresh [config]` recomputes every materialized view on the database `DATABASE_URL` names, or only `--view <id>`, and exits.

:::details When a recompute fails

- A failed scheduled recompute is logged, the view keeps its previous rows, and the next tick tries again.
- `sovrium refresh` names a view it could not recompute and exits 1. That view keeps its previous rows.
- A recompute by the schedule or by `sovrium refresh` stops after 15 minutes and keeps the previous rows.
- A scheduled recompute is skipped while the previous one of the same view is still running.

:::

## Without blocking readers

A view naming `refresh.key`, the columns that identify one row, is recomputed while readers keep the previous rows. A view without a key is locked until the recompute ends.

:::details When a keyed recompute fails

- Sovrium creates a unique index on the key.
- A recompute that would give two rows one key fails, and the view keeps its previous rows. Pick columns that are unique in the query's result.

:::

## A column a view reads

Removing or renaming a column that a view's query still reads stops the start before anything changes. Change the view's query in the same change. This holds for every query view, materialized or not.

```text
The view "<id>" reads the column "<column>" of the table "<table>", which this change removes or renames: change the view's query in the same change.
```

## On SQLite

SQLite has no materialized view, so the view is a plain one, always current. The `refresh` keys are accepted, nothing is scheduled, and `sovrium refresh` answers that the view is always current.

## Configuration

<!-- sovrium:options ViewRefreshSchema -->
