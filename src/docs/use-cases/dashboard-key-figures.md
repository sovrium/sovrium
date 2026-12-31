# Dashboard with key figures

> A page of figure cards, such as this month's revenue and the number of open deals.

Use when the person asks: "show me this month's revenue and the number of open deals", "a dashboard with my key numbers", "see my figures at a glance".

## What it means

Each figure is a `kpi` card: a count, sum or average the server computes over the records its `dataSource` selects. A relative date (`$startOfMonth`) keeps it current.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - name: deals
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: stage, type: single-select, options: [Open, Won, Lost], default: Open }
      - { id: 4, name: closed_on, type: date }
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: [admin] }
pages:
  - name: dashboard
    path: /dashboard
    access: { require: authenticated, redirectTo: /login }
    components:
      - type: kpi
        label: Won this month
        dataSource:
          table: deals
          filter:
            - { field: stage, operator: eq, value: Won }
            - { field: closed_on, operator: gte, value: $startOfMonth }
        kpiAggregate: { function: sum, field: amount }
        kpiFormat: { type: currency, options: { currency: EUR } }
      - type: kpi
        label: Open deals
        dataSource: { table: deals, filter: [{ field: stage, operator: eq, value: Open }] }
        kpiAggregate: { function: count }
```

## Engine features

- **KPI Cards**: `kpiAggregate` and `kpiFormat`.
- **Relative Dates**: `$startOfMonth`, `$today-7d`, resolved on every read.
- **Layout Components**: a `grid` to set the cards side by side.

## Prove it live

`sovrium validate` passes. Signed in, `/dashboard` shows two cards; marking a deal Won with today's date raises the first on reload.

## When they say it's wrong

- "Compare with last month": add `trend` (**KPI Cards**).
