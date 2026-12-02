# The Timeline Component

> The `timeline` as a rail of authored events, or a Gantt of records with resizing, dependencies, milestones, critical path and totals.

A `timeline` without a `dataSource` is a vertical rail of the events you write, one dot per child.

```yaml
- type: timeline
  children:
    - { type: text, element: h3, content: Kickoff }
    - { type: text, element: h3, content: Beta }
    - { type: text, element: h3, content: Launch }
```

## A Gantt of records

With a `dataSource`, it draws each record as a bar on a time axis, grouped into lanes. Its settings live in `props`.

```yaml
- type: timeline
  dataSource: { table: tasks }
  props:
    startField: starts_on
    endField: due_on
    labelField: title
    groupBy: owner # one lane per person, headed by their name
    colorField: phase
    defaultZoom: week
    resizable: true # drag a bar's ends to change its dates
    showDependencies: true
    milestones: true # a one-day record draws as a diamond
    criticalPath: true
```

Releasing a handle saves the nearest whole day as an ordinary record update; a refused update moves the bar back. Only readers who may write the date get handles, and never over a `system` source.

`showDependencies` draws a connector to each following record, from `dependencyField` or the table's `dateDependencies`. `criticalPath` marks the chain that ends the plan, outlined in the destructive colour and announced as "critical path".

## Totals per period

`summary` adds a row under each lane and under the whole timeline, one cell per period of the zoom (UTC days, weeks from Monday, months).

```yaml
- type: timeline
  dataSource: { table: assignments }
  props:
    startField: starts_on
    endField: ends_on
    groupBy: engineer
    summary: { function: utilization, field: hours_per_day, capacityField: capacity }
```

`count` counts the records overlapping a period. `sum`, `average`, `min`, `max`, `range` and `median` read `field`. `utilization`, per lane only, shows the share of capacity taken as a percent, marked `high` from 75% and `over` from 100%.

:::details When a timeline is refused, or draws less

- `children` and `dataSource` together are refused at validation. Drop one.
- Refused when the config is read: a summary other than `count` without `field`; a `field` or `capacityField` that is not a number (a lookup, rollup or formula is accepted); `utilization` without `capacityField` and `groupBy`; `criticalPath` without `showDependencies`.
- A window over 366 periods draws no summary.
- A field the reader may not read is left out: no colour, no lanes, no label or no connectors. Without `startField` access the timeline is left out of her page.
- Records she may not read are never drawn, linked or counted.

:::

Each part carries a `data-slot` you can target: `timeline`, `timeline-item`, `timeline-marker`, `timeline-connector` on the rail; `timeline-row`, `timeline-bar`, `timeline-axis`, `timeline-today`, `timeline-handle`, `timeline-milestone`, `timeline-summary` on the Gantt.

<!-- sovrium:options type:timeline depth=3 -->
