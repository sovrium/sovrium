# The Timeline Component

> The `timeline` as a rail of authored events, or a Gantt of records with resizing, dependencies, milestones, critical path and totals.

Use when the person asks: "show the project plan as a Gantt chart", "let me drag a task to change its dates", "show who is overbooked each week", "draw a timeline of our milestones".

## Operation

No operation ships for this yet: edit the config below.

## Config

With a `dataSource`, each record is a bar on a time axis, grouped into lanes; the settings live in `props`. Without one, a `timeline` is a vertical rail of its `children`, one dot per child.

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: starts_on, type: date }
      - { id: 3, name: due_on, type: date }
      - { id: 4, name: owner, type: single-line-text }
      - { id: 5, name: phase, type: single-select, options: [Design, Build, Launch] }
pages:
  - name: plan
    path: /plan
    components:
      - type: timeline
        dataSource: { table: tasks }
        props:
          startField: starts_on
          endField: due_on
          labelField: title
          groupBy: owner # one lane per value, headed by it
          colorField: phase
          defaultZoom: week
          resizable: true # drag a bar's ends to change its dates
          milestones: true # a one-day record draws as a diamond
          summary: { function: count } # a totals row per lane and per period
```

<!-- sovrium:options type:timeline depth=3 -->

## Constraints on the Gantt

- Releasing a handle saves the nearest whole day as a record update; a refused update moves the bar back. Only readers who may write the date get handles, and never over a `system` source.
- `colorField` fills each bar with its option's colour. An option with no colour of its own takes your design's `chart-1`, `chart-2`, … by its place in the option list.
- `showDependencies` draws a connector to each following record, from `dependencyField` or the table's `dateDependencies`. `criticalPath` marks the chain that ends the plan, outlined in the destructive colour and announced as "critical path".
- Refused at validation: `children` and `dataSource` together. Drop one.
- Refused when the config is read: `criticalPath` without `showDependencies`.
- On a large table the timeline draws its first 500 items by start date and says so: "Showing 500 of M items". Every lane is drawn, even one whose items all come later; a lane over a relationship is headed by the linked record's label. A search on the page narrows it.
- Records with no start date are neither drawn nor counted.
- Each part carries a `data-slot`: `timeline`, `timeline-item`, `timeline-marker`, `timeline-connector` on the rail; `timeline-row`, `timeline-bar`, `timeline-axis`, `timeline-today`, `timeline-handle`, `timeline-milestone`, `timeline-summary` on the Gantt.

## Constraints on totals and access

- `summary` adds a row under each lane and under the whole timeline, one cell per period of the zoom (UTC days, weeks from Monday, months).
- `count` counts the records overlapping a period. `sum`, `average`, `min`, `max`, `range` and `median` read `field`.
- `utilization`, per lane only, shows the share of capacity taken as a percent, marked `high` from 75% and `over` from 100%: `{ function: utilization, field: hours_per_day, capacityField: capacity }`.
- Refused when the config is read: a summary other than `count` without `field`; a `field` or `capacityField` that is not a number (a lookup, rollup or formula is accepted); `utilization` without `capacityField` and `groupBy`.
- A window over 366 periods draws no summary.
- A field the reader may not read is left out: no colour, lanes, label or connectors. Without `startField` access the timeline is left out of her page.
- Records she may not read are never drawn, linked or counted.

## Prove it live

Open `/plan`: one lane per owner, a bar per task between its two dates, a count row under each lane. Drag a bar's end and reload: `due_on` moved to the day you dropped it on.
