# Charts

> The `chart` component: records grouped, totalled per group and plotted as one of eight chart types, with series, a legend and a tooltip.

Use when the person asks: "a chart of tickets per category", "show deals by stage as bars", "a donut of the top five categories", "a small strip of failed checks in red".

## Operation

`add_summary` with `by` adds a bar `chart` to a page: one bar per option of a choice detail, or per month of a date detail. `show` is `count`, or `total` / `average` of the number or money detail named in `of`; `if` filters the records (up to 3 conditions):

```bash
sovrium op add_summary --json '{"entity": "Deals", "show": "total", "of": "Amount", "by": "Stage", "page": "Dashboard"}'
```

Refused: a `by` not a choice or a date, an `of` not a number or money. Without `page`, it goes on a Dashboard for signed-in people; an app nobody signs in to must name a page. Another chart type, colours or a legend have no operation yet: edit the config below.

## Config

```yaml
tables:
  - name: tickets
    fields:
      - { id: 1, name: subject, type: single-line-text }
      - { id: 2, name: category, type: single-select, options: [Billing, Bug, Access, Other] }
pages:
  - name: support
    path: /support
    components:
      - type: chart
        chartType: donut
        dataSource: { table: tickets }
        chartAggregate:
          function: count
          groupBy: category # required: the field whose values are the slices
          limit: 5 # the five largest, then one "Other" slice
          otherLabel: Everything else
          order: value-desc
        legend: { position: bottom, visible: true }
```

<!-- sovrium:options type:chart depth=3 -->

## Constraints on grouping

- `chartType` is `bar`, `line`, `area`, `pie`, `donut`, `scatter`, `radar` or `radial`.
- `function` is `count`, `sum`, `avg`, `min`, `max`, `countDistinct`, `countEmpty` or a percentile (`p50`, `p75`, `p90`, `p95`, `p99`, interpolated the same on SQLite and PostgreSQL). Every function but `count` needs a `field`.
- `order` is `option`, `label`, `value-asc` or `value-desc`. Left out, a select or status field follows its options, a pie or donut runs largest first, anything else sorts by name.
- A select-field grouping paints each bar or slice in its option's colour. A `user` or relationship grouping is named by the linked label.
- A view-bound chart cannot use `bins`, `countDistinct` or `countEmpty`. Bind the table with a `filter` instead.
- Dates, intervals and histograms: **Charts over Time and Histograms**.
- Reference: shadcn/ui Chart.

## Constraints on series and look

- Under `chartAggregate`, one `series` (`field`, `label`, `color`, `icon`, `stack`, `fillOpacity`) names and colours the aggregate. Refused at boot: a second entry. Without `series`, the colour is `chartAggregate.color`.
- A `color` is a theme colour, a raw value or `{ light, dark }`.
- `legend.position` is `top`, `bottom`, `left`, `right` or `none`; prefer `top` or `bottom` in a narrow column. The `tooltip` indicator is `dot`, `line` or `dashed`; its `format` reads `{label}` and `{value}`.
- A `currency` axis writes compact ticks in the field's currency (`€3.5K`). A month reads as its short name, with the year once the axis spans two years.
- `dataLabels` writes values on a bar chart (off by default) and labels on a pie or donut (on by default), outlined in the page's background colour inside a bar.
- A bar, line or area chart also gives its values as a table screen readers read.
- A chart fills its container's width and derives its height from it; `height` fixes it in pixels. Two charts in a two-column `grid` are each shorter.
- `chartVariant: strip` draws marks only: no axis, grid line or legend. `barColor: [{ when: { field: ok, eq: false }, tone: error }]` colours bars by a rule.
- `emptyMessage` replaces the empty chart's words; `emptyState` gives it a `name`, a `title` and a `description` instead.

## Prove it live

Open `/support`: a donut with one slice per category, the largest first, each in its own colour, and a legend below.
