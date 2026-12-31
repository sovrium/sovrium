# Refreshing Materialized Views

> Recompute the materialized views of an app on PostgreSQL with `sovrium refresh`, all of them or one, and exit.

Use when the person asks: "the revenue report shows yesterday's numbers", "update the figures now", "recompute the report after the import", "refresh the stats every night from my own scheduler".

## Operation

No operation ships for this: the person's AI runs, with `DATABASE_URL` naming the app's database and no need to start the app:

```console
$ DATABASE_URL=postgres://… sovrium refresh app.yaml --view revenue_by_customer
Refreshed the materialized view "revenue_by_customer".
```

`Usage: sovrium refresh [config] [--view <id>]`. Without `--view`, every materialized view in the config is recomputed. Run it from a shell, a deploy step or your own scheduler.

## Config

A view is materialized when it has a `query` and `materialized: true`:

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: customer, type: single-line-text }
      - { id: 2, name: amount, type: decimal }
    views:
      - id: revenue_by_customer
        name: Revenue by customer
        query: SELECT customer, SUM(amount) AS revenue FROM orders GROUP BY customer
        materialized: true
```

To refresh on a schedule instead, see [Materialized views](/en/docs/table-materialized-views).

## Constraints

- An id that is not a materialized view of the config is refused before anything runs: `No materialized view "<id>" is declared in <file>.`, exit 1. Check the view's `id` and `materialized: true`.
- A config with none prints `<file> declares no materialized view: there is nothing to refresh.` and exits 0.
- A view that cannot be recomputed, such as a keyed view whose new rows would give two rows one key, keeps its rows; the command names it with the database's reason, refreshes the others, and exits 1.
- On SQLite a materialized view is a plain view, always current: it prints `The materialized view "<id>" is always current on SQLite, where it is a plain view: there is nothing to refresh.` for each, and exits 0.
- Exit `0`: every view was recomputed, or is always current. Exit `1`: a view is not declared, or could not be recomputed.

## Prove it live

One `Refreshed the materialized view "<id>".` line per view; query the view from your SQL client and the new rows are there.
