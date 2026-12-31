# Sales chart by month

> A bar chart of the total sales of each month.

Use when the person asks: "a chart of sales per month", "show revenue over time", "graph my monthly turnover".

## What it means

A `chart` groups records and totals each group. Grouping the `orders` by their date with `interval: month` gives one bar per month, summing `amount`.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
tables:
  - name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
      - { id: 3, name: ordered_on, type: date }
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: [admin] }
pages:
  - name: sales
    path: /sales
    access: { require: authenticated, redirectTo: /login }
    components:
      - type: chart
        chartType: bar
        dataSource: { table: orders }
        chartAggregate: { function: sum, field: amount, groupBy: ordered_on, interval: month }
        xAxis: { field: ordered_on, label: Month, format: date }
        yAxis: { field: amount, label: Sales, format: currency }
        series: [{ field: amount, label: Sales, color: primary }]
```

## Engine features

- **Charts**: `chartType`, `chartAggregate`, axes and `series`.
- **Date & Time Fields**: the date the months are read from.

## Prove it live

`sovrium validate` passes. Signed in, `/sales` shows one bar per month that has orders, labelled by the month's short name.

## When they say it's wrong

- "Show the empty months": `fillEmpty: true` in `chartAggregate`.
- "A line, not bars": `chartType: line`.
- "Only the last year": `filter: [{ field: ordered_on, operator: gte, value: $today-52w }]` in `dataSource`.
