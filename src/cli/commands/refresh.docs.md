# Refreshing Materialized Views

> Recompute the materialized views of an app on PostgreSQL with `sovrium refresh`, all of them or one, and exit.

`sovrium refresh` recomputes materialized views now, on the database `DATABASE_URL` names, without starting the app. Run it from a shell, a deploy step or your own scheduler.

```text
Usage: sovrium refresh [config] [--view <id>]
```

```console
$ DATABASE_URL=postgres://… sovrium refresh app.yaml --view revenue_by_customer
Refreshed the materialized view "revenue_by_customer".
```

Without `--view`, every materialized view in the config is recomputed. To refresh on a schedule instead, see [Materialized views](/en/docs/table-materialized-views).

:::details When a view is not refreshed

- **The id is not a materialized view of the config.** The command refuses before anything runs and exits 1. Check the view's `id` and `materialized: true`.
- **A view cannot be recomputed**, such as a keyed view whose new rows would give two rows one key. The view keeps its rows; the command names it with the database's reason, refreshes the others, and exits 1.
- **On SQLite** a materialized view is a plain view, always current. The command says so for each view and exits 0.

| Exit code | Meaning                                            |
| --------- | -------------------------------------------------- |
| `0`       | Every view was recomputed, or is always current    |
| `1`       | A view is not declared, or could not be recomputed |

:::
