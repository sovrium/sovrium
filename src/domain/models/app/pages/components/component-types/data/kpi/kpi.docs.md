# KPI Cards

> The `kpi` component: one figure (a count, a total, an average) over the records it reads, with an optional trend, sparkline, thresholds and tone.

Use when the person asks: "show how many deals are open", "the total revenue this month on the dashboard", "the average response time", "turn the figure red above 10 incidents".

## Operation

`add_summary` adds a `kpi` card to a page: `show` is `count`, or `total` / `average` of the number or money detail named in `of` (written in the app's currency for money); `if` filters the records, with up to 3 conditions:

```bash
sovrium op add_summary --json '{"entity": "Deals", "show": "count", "if": [{"detail": "Status", "is": "equal-to", "value": "Open"}], "title": "Open deals"}'
```

Refused: a `total` or `average` without `of`, or of a detail that is not a number or money. Without `page`, the card goes on a Dashboard for signed-in people, made at first use; an app nobody signs in to must name a page it has. A trend, a sparkline or thresholds have no operation yet: edit the config below.

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: total, type: currency, currency: EUR }
      - { id: 2, name: created_at, type: created-at }
pages:
  - name: revenue
    path: /revenue
    components:
      - type: kpi
        label: Revenue
        icon: banknote
        description: All orders
        dataSource: { table: orders }
        kpiAggregate: { function: sum, field: total }
        kpiFormat: { type: currency, options: { currency: EUR } }
        trend: { comparisonPeriod: previousMonth, direction: up, changePercent: 12.4, color: green }
        sparkline: { field: total, groupBy: created_at, interval: day, days: 30 }
```

<!-- sovrium:options type:kpi depth=3 -->

## Constraints on the figure

- The server computes the figure over every matching record.
- `kpiAggregate.function` is `count`, `sum`, `avg`, `min`, `max`, `ratio`, `countDistinct`, `countEmpty` or a percentile (`p50`, `p75`, `p90`, `p95`, `p99`). Every function but `count` and `ratio` needs a `field`.
- `kpiFormat.type` is `number`, `currency`, `percentage`, `compact`, `bytes` or `duration`, in the page language. A `currency` figure keeps the field's precision. `options: { maximumFractionDigits: '1' }` reads 493.875 as 493.9.
- `duration` reads milliseconds; add `options: { unit: s }` for seconds. A field that declares its own `thousandsSeparator` keeps it on every page.
- An `avg` or a percentile over no value shows a dash, not `0`. A `sum` or a `count` of nothing is `0`.
- A view-bound KPI cannot use `countDistinct` or `countEmpty`. Bind the table with a `filter` instead.
- A rate between two counts, or a figure read from a system endpoint: **Rates and Live Figures in a KPI**.

## Constraints on trend, sparkline and colour

- `trend` needs `comparisonPeriod`, `direction` (`up`, `down` or `flat`) and `changePercent`. `color` paints the arrow, and you choose it: revenue up is green, churn up is red.
- `sparkline` needs `field`, `groupBy`, `interval` (`minute`, `hour`, `day`, `week` or `month`) and `days`. `interval: hour` with `days: 1` draws the last 24 hours.
- `thresholds` recolour the card once the figure crosses a value, in `red`, `green`, `yellow`, `blue` or `gray`.
- `size` sets the figure's size per breakpoint (`sm`, `md` or `lg`), as in `{ mobile: sm, md: md }`. `tone` gives it a fixed colour (`success`, `warning`, `error` or `muted`). A matching threshold wins over the tone.

## Prove it live

Open `/revenue`: the card reads the sum of every order in euros, with a green arrow and a 30-day sparkline.
