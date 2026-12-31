# Materialized views

> Views that store their rows on PostgreSQL, recomputed by the migrations that change them, on a schedule, or on demand, without blocking readers once they name their key.

Use when the person asks: "my revenue report query is too slow", "precompute this aggregation every hour", "cache the totals my BI tool reads", "refresh the stored report now".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: amount, type: decimal }]
    views:
      - id: revenue_by_month
        name: Revenue by month
        query: SELECT date_trunc('month', created_at) AS month, SUM(amount) AS revenue FROM orders GROUP BY 1
        materialized: true # stores the rows; they are as old as the last recompute
        refresh: { schedule: '0 * * * *', key: [month] } # hourly, without blocking readers
```

## Constraints on what it serves

- Like every view written as a query, the app serves none of its rows. They are for your own SQL clients.
- Removing or renaming a column that a view's query still reads stops the start before anything changes; change the view's query in the same change. This holds for every query view, materialized or not:

```text
The view "<id>" reads the column "<column>" of the table "<table>", which this change removes or renames: change the view's query in the same change.
```

## Constraints on recomputes

- Three things recompute it: a migration that changes the view or a table it reads; `refresh.schedule`, a cron expression read like a cron trigger's, in the operator timezone; `sovrium refresh [config]`, which recomputes every materialized view on the database `DATABASE_URL` names, or only `--view <id>`, and exits.
- A failed scheduled recompute is logged, the view keeps its previous rows, and the next tick tries again.
- `sovrium refresh` names a view it could not recompute and exits 1. That view keeps its previous rows.
- A recompute by the schedule or by `sovrium refresh` stops after 15 minutes and keeps the previous rows.
- A scheduled recompute is skipped while the previous one of the same view is still running.

## Constraints on `refresh.key`

- A view naming `refresh.key`, the columns that identify one row, is recomputed while readers keep the previous rows. A view without a key is locked until the recompute ends.
- Sovrium creates a unique index on the key.
- A recompute that would give two rows one key fails, and the view keeps its previous rows. Pick columns that are unique in the query's result.

## Constraints on SQLite

- SQLite has no materialized view, so the view is a plain one, always current. The `refresh` keys are accepted, nothing is scheduled, and `sovrium refresh` answers that the view is always current.

## Prove it live

`sovrium refresh app.yaml --view revenue_by_month` exits 0 on PostgreSQL; then `SELECT * FROM revenue_by_month` in your SQL client shows the recomputed rows.

<!-- sovrium:options ViewRefreshSchema -->
