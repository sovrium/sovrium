# SQL Views

> A view written as a raw SQL `query`, stored as a database view for your own SQL clients and reports; nothing in the app serves its rows.

Use when the person asks: "a monthly revenue query for our BI tool", "write the report in SQL", "a view my spreadsheet connector can read from the database", "a report a filter can't express".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: amount, type: decimal }]
    views:
      - id: monthly_revenue
        name: Monthly Revenue
        query: SELECT date_trunc('month', created_at) AS month, SUM(amount) AS revenue FROM orders GROUP BY 1 ORDER BY 1
```

## Constraints

- Nothing in the app serves a query view's rows, since its output carries no row rules or field grants. To show a figure to readers, bind a `kpi` or `chart` to the table or a declarative view.
- The database runs the query with the app's own connection role, so anyone who can read the database can read its rows. Connect with a role that reaches only what the app needs.
- One statement only. A second statement, or a parameter such as `?` or `:name`, is refused: write the value itself.
- `sovrium validate` reads it with the engine it will run on. With no `DATABASE_URL`, it reads with SQLite's rules and prints a `Warning:` line for anything only PostgreSQL would refuse.
- A query is passed as written: `date_trunc` above is PostgreSQL-only SQL.
- A query view takes no `permissions` and no `feed`. A page component, page button, graph source or link selection naming it is refused. The API answers it as a view the table does not declare.
- It is stored as a database view under its id, which must differ from every table name and every other table's views.
- Add `materialized: true` to store its result (**Materialized Views**). On SQLite, `materialized` creates a plain view and its refresh does nothing.

## Prove it live

After `sovrium start` on PostgreSQL, `SELECT * FROM monthly_revenue` in your SQL client lists one row per month; `GET /api/tables/orders/views/monthly_revenue/records` answers `404`.
