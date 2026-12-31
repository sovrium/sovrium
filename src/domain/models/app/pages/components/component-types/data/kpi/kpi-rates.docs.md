# Rates and Live Figures in a KPI

> A `kpi` card showing two counts as one percentage (`function: ratio`), or a figure read from a system endpoint and read again on an interval.

Use when the person asks: "show our reply rate", "meetings booked out of calls made", "the number of failed automations in the last 24 hours, kept up to date".

## Operation

No operation ships for this yet: edit the config below. `add_summary` makes a count, a total or an average, never a ratio.

## Config

```yaml
tables:
  - name: conversations
    fields:
      - { id: 1, name: channel, type: single-select, options: [linkedin, email] }
      - { id: 2, name: status, type: single-select, options: [contacted, replied] }
pages:
  - name: outreach
    path: /outreach
    components:
      - type: kpi
        label: LinkedIn reply rate
        dataSource:
          table: conversations
          filter: [{ field: channel, operator: eq, value: linkedin }]
        kpiAggregate:
          function: ratio
          numerator: { filter: [{ field: status, operator: eq, value: replied }] }
          denominator: { filter: [{ field: status, operator: isNotEmpty }] }
          caption: '{numerator} replied out of {denominator} contacted'
        kpiFormat: { type: percentage }
```

## Constraints on a ratio

- `numerator` and `denominator` each take a `filter`, applied on top of the card's `dataSource.filter`.
- The footer reads `3 / 8` unless you set a `caption`; `caption: false` removes it.
- Refused: `numerator`, `denominator` or `caption` with any function but `ratio`. A `ratio` needs both sides.
- An empty denominator shows a dash over `0 / 0`, not `0%`.
- `ratio` is for KPI cards only. A chart or a table summary cannot use it.

## Constraints on a system read

- `dataSource: { system: { endpoint, valuePath } }` reads the figure at `valuePath` of a platform endpoint (`/api/admin/automations/overview` at `totals.failures_24h`), once when the page opens.
- A `pollIntervalMs` (1,000 to 300,000) reads it again on that interval while the tab is visible.
- A failed poll keeps the last figure on screen.
- Cards polling one endpoint with the same `query` and interval share one request.

## Prove it live

Open `/outreach`: the card reads a percentage, with "2 replied out of 5 contacted" under it.
