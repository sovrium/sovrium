# Data Chart Component

> **Feature Area**: Pages - Data Chart Visualization
> **Schema**: `src/domain/models/app/pages/components/index.ts#chart`
> **E2E Specs**: `specs/pages/data-components/data-chart/`

---

## Overview

Sovrium pages can include data chart components that bind to table data and render interactive visualizations. The chart is a page section component (`type: 'chart'`) that reuses the existing `DataSourceSchema` for data binding and adds chart-specific configuration for chart type, axes, series, legends, tooltips, and aggregate functions. Charts render as SVG for crisp display at any resolution and support responsive sizing.

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-001: Basic Chart

**As a** developer,
**I want to** add a chart component to a page bound to table data,
**so that** I can visualize records as bar, line, pie, area, donut, or scatter charts.

### Configuration

```yaml
pages:
  # Simple bar chart
  - name: sales-dashboard
    path: /dashboard/sales
    components:
      - type: chart
        dataSource:
          table: orders
        chartType: bar
        xAxis:
          field: category
        yAxis:
          field: revenue
          format: currency
        emptyMessage: No sales data available

  # Line chart with date axis
  - name: analytics
    path: /analytics
    components:
      - type: chart
        dataSource:
          table: pageviews
          sort:
            - field: date
              direction: asc
        chartType: line
        xAxis:
          field: date
          format: date
        yAxis:
          field: views
          label: Page Views

  # Pie chart
  - name: breakdown
    path: /reports/breakdown
    components:
      - type: chart
        dataSource:
          table: expenses
        chartType: pie
        xAxis:
          field: category
        yAxis:
          field: amount
          format: currency
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                          | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-001                     | `type: 'chart'` is a valid component type in page components                                                                                                                       | ✅     |
| APP-PAGES-CHART-002                     | `chartType` supports bar, line, pie, area, donut, scatter                                                                                                                          | ✅     |
| APP-PAGES-CHART-003                     | `dataSource` binds chart to table data (reuses DataSourceSchema)                                                                                                                   | ✅     |
| APP-PAGES-CHART-004                     | `xAxis.field` and `yAxis.field` map table fields to chart axes                                                                                                                     | ✅     |
| APP-PAGES-CHART-005                     | Chart renders as SVG element                                                                                                                                                       | ✅     |
| APP-PAGES-CHART-006                     | `emptyMessage` displays when data source returns no records                                                                                                                        | ✅     |
| APP-PAGES-CHART-033                     | Two charts of equal width draw equal-height plot areas                                                                                                                             | ✅     |
| APP-PAGES-CHART-038                     | A chart stays landscape at phone width, full width and in a narrow column                                                                                                          | ✅     |
| APP-PAGES-CHART-BASIC-REGRESSION        | User can complete full basic chart workflow                                                                                                                                        | ✅     |
| APP-PAGES-CHART-BASIC-REGRESSION-2      | The engine decides a chart's shape — equal width gives equal plot height, and a phone keeps it landscape                                                                           | ⏳     |
| APP-PAGES-CHART-052                     | A chart over a table the visitor may not read renders nothing of that table: no island, no field name and no category option in the page                                           | ✅     |
| APP-PAGES-CHART-053                     | A chart over a readable table carries neither the name nor the options of a category field its reader may not read: it cannot be drawn without it, so it is withheld from her page | ✅     |
| APP-PAGES-CHART-HIDDEN-FIELD-REGRESSION | A member reads a deal chart that names no field she may not read                                                                                                                   | [ ]    |
| APP-PAGES-CHART-PERMISSION-REGRESSION   | A chart shows nothing of a table its visitor may not read                                                                                                                          | [ ]    |
| APP-PAGES-CHART-056                     | `chartType: radar` draws one labelled spoke per category and a closed shape for the values                                                                                         | ✅     |
| APP-PAGES-CHART-057                     | `chartType: radial` draws one labelled arc per category around a common centre                                                                                                     | ✅     |
| APP-PAGES-CHART-RADAR-RADIAL-REGRESSION | A sales lead compares four regions on a radar and on a radial chart                                                                                                                | [ ]    |
| APP-PAGES-CHART-070                     | A chart with no `dataSource` draws its missing-binding notice in the page language, and the page raises no error                                                                   | ✅     |
| APP-PAGES-CHART-071                     | A chart bound to a table with records but declaring no axes, no `chartAggregate` and no `series` draws its missing-axes notice                                                     | ✅     |
| APP-PAGES-CHART-072                     | A height given to the chart through `props.className` caps it: the card and its plot stay inside that height, with or without a legend, and the next element is not overlapped     | ✅     |
| APP-PAGES-CHART-BASIC-REGRESSION-3      | An author drafts a French dashboard and sizes an expense chart herself                                                                                                             | ⏳     |

A chart declares its `height` only when it wants a fixed one (`APP-PAGES-CHART-SHAPES-006`); otherwise
the height is the engine's to keep consistent.

There is ONE height in the chart subtree — `CHART_BODY` — so every chart draws the same plot height
whichever canvas renders it, and `computeChartShellClasses()` carries no height at all so no caller
can append a second one. APP-PAGES-CHART-033 pins the INVARIANT rather than the number: equal width
must give equal plot height.

### The height is an ASPECT RATIO with a floor, not a fixed number

**A chart is 2:1, and never shorter than 160 px.**

A fixed pixel height is width-blind: the same box is a squat letterbox in a wide card and a PORTRAIT
rectangle in a narrow one, which is the one shape a chart of categories against values should never
be. A ratio is just as RESOLVED as a pixel figure — the height has to be decided before measurement,
or the SVG never draws — while keeping one shape at every width.

- **2:1** resolves a 578 px wide body to 289 px, a comfortable reading size on a desktop.
- **The 160 px floor** exists because the vertical chrome — the axis band plus its tick labels — is a
  **constant 49 px** whatever the height. Shrink the box and it is the plot area, not the chrome, that
  disappears. 160 is the smallest step at which the drawing area (111 px) is more than twice its own
  chrome. It binds below roughly 320 px of body width — at phone widths only; everywhere else the
  ratio decides.

**APP-PAGES-CHART-038 pins the promise, not the mechanism**: a chart is wider than it is tall at
phone width, read off the rendered box. It deliberately names neither bound nor the ratio, so a bound
may be added or moved without touching it. It is scoped to the DEFAULT stacked form (legend above the
plot, or none).

**Excluded: a side-placed legend.** `legend.position: left` or `right` leaves a 152 px body at phone
width, which the 160 px floor makes 0.95:1 — very slightly taller than wide. No floor can make a
152 px box landscape without collapsing the plot into its own axis labels.

**There is no ceiling**: a very wide body, 966 px for instance, resolves to a chart 483 px tall.

### Radar and radial

**Radar** draws categories as spokes around a centre, each value a distance along its spoke, joined into one closed shape; **radial** draws each category as an arc around a common centre, its length proportional to its value. `bar` stays the default. Criteria 056 and 057 read the chart through `data-chart-type`, the category labels and the drawn geometry, never a class or a library's markup, so they survive a change of drawing library.

A fragment of a page's `components`:

```yaml
- type: chart
  chartType: radar
  dataSource:
    table: regional_sales
  xAxis:
    field: region
  yAxis:
    field: revenue
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#chart` → `ChartTypeSchema`, `ChartAxisSchema`
- **The single height**: `src/presentation/design/chart-default-classes.ts` → `CHART_BODY` and `CHART_BODY_BESIDE` (the same resolution as a flex item beside a legend). `computeChartShellClasses()` deliberately carries none, so no chart can append a second one.

### The chart files

The charts render through recharts, composed the way shadcn/ui's `Chart` composes it.

- **Bar and line over categories**: `src/presentation/islands/chart/category-charts.tsx` → `CategoryBarChart`, `CategoryLineChart`, reached through `chart-category-canvas.tsx` → `renderCategoryChart`
- **Pie and donut**: `src/presentation/islands/chart/arc-chart.tsx` → `ArcChart`
- **Charts bound through `series`**: `src/presentation/islands/chart/series-chart.tsx` → `SeriesChart`, its marks in `cartesian-marks.tsx`
- **Axes**: `src/presentation/islands/chart/cartesian-axes.tsx`
- **Legend**: `src/presentation/islands/parts/chart-primitives.tsx` → `ChartLegendContent`, placed by `chart-frame.tsx` → `ChartFrame`
- **Callout**: `src/presentation/islands/parts/chart-primitives.tsx` → `ChartTooltip`, `ChartTooltipContent`

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-002: Axis & Labels

**As a** developer,
**I want to** configure axis labels, formatting, grid lines, and scale,
**so that** chart axes display data with correct formatting and visual guides.

### Configuration

```yaml
pages:
  - name: revenue-report
    path: /reports/revenue
    components:
      - type: chart
        dataSource:
          table: revenue
        chartType: bar
        xAxis:
          field: month
          label: Month
          format: date
        yAxis:
          field: amount
          label: Revenue ($)
          format: currency
          scale: linear
          gridLines: true

  # The same axis configuration on a chart bound through `series`. A chart may
  # declare `series` for its marks AND `yAxis` for how its value axis reads;
  # the display keys mean the same thing on both bindings.
  - name: channel-report
    path: /reports/channels
    components:
      - type: chart
        dataSource:
          table: channels
        chartType: bar
        xAxis:
          field: quarter
        yAxis:
          field: direct
          label: Amount
          format: currency
          scale: logarithmic
          gridLines: true
        series:
          - field: direct
            label: Direct
          - field: organic
            label: Organic
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                          | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-007               | `xAxis.field` and `yAxis.field` bind axes to table fields                                                                                                                          | ✅     |
| APP-PAGES-CHART-008               | `label` provides custom axis title text                                                                                                                                            | ✅     |
| APP-PAGES-CHART-009               | `format` applies display formatting (date, currency, number, percent)                                                                                                              | ✅     |
| APP-PAGES-CHART-010               | `gridLines` toggles horizontal/vertical reference lines                                                                                                                            | ✅     |
| APP-PAGES-CHART-011               | `scale` supports linear and logarithmic axis scaling                                                                                                                               | ✅     |
| APP-PAGES-CHART-AXIS-REGRESSION   | User can complete full axis configuration workflow                                                                                                                                 | ✅     |
| APP-PAGES-CHART-034               | `yAxis.label` titles the value axis of a chart bound through `series`                                                                                                              | ✅     |
| APP-PAGES-CHART-035               | `yAxis.gridLines` draws reference lines on a `series`-bound chart, and only when declared                                                                                          | ✅     |
| APP-PAGES-CHART-036               | A `series`-bound chart labels its value axis with ticks in the `yAxis.format` declared                                                                                             | ✅     |
| APP-PAGES-CHART-037               | `yAxis.scale: logarithmic` re-places values against a linear axis                                                                                                                  | ✅     |
| APP-PAGES-CHART-AXIS-REGRESSION-2 | A `series`-bound chart honours its full `yAxis` display configuration                                                                                                              | ⏳     |
| APP-PAGES-CHART-050               | A month axis names each month in the page language (`Jul`, `juil.`), adding the year only when the axis spans more than one year                                                   | ✅     |
| APP-PAGES-CHART-051               | A currency value axis writes its ticks in the page language compact notation with the field currency (`€3.5K`), never with cents                                                   | ✅     |
| APP-PAGES-CHART-054               | An aggregate area chart of a euro field names its series after the field and writes its ticks in euros (`€3.5K`), never in dollars                                                 | ✅     |
| APP-PAGES-CHART-055               | A coloured aggregate line chart of a euro field writes its ticks in euros and never shows the internal value key                                                                   | ✅     |
| APP-PAGES-CHART-AXIS-REGRESSION-3 | A finance lead reads monthly spend by month name and in compact euros                                                                                                              | [ ]    |
| APP-PAGES-CHART-073               | A bar chart's category and value tick labels read at 4.5:1 against the chart card, in the light and in the dark scheme                                                             | ✅     |
| APP-PAGES-CHART-074               | A value axis over whole numbers never prints a fractional tick: a busiest bar of one reads `0` and `1`, a count of three ticks in whole numbers up to `3`                          | ✅     |
| APP-PAGES-CHART-075               | A `week` or `day` bucket names the day and the short month it starts on in the page language (`5 Oct`, `5 oct.`, `6 Oct`), the year only when the axis spans two, never an ISO key | ✅     |
| APP-PAGES-CHART-076               | A cartesian chart draws no axis baseline, with or without `gridLines`: its only lines are the grid rules, and a chart without them draws no line at all                            | ✅     |
| APP-PAGES-CHART-079               | A narrow chart of twelve months draws only the category labels that fit beside each other, the first among them; a chart wide enough for all twelve names every month              | ✅     |
| APP-PAGES-CHART-080               | When a chart is resized, the category labels it draws are chosen again for its new width, never overlapping                                                                        | ✅     |
| APP-PAGES-CHART-081               | On a 375 px phone, a chart of six months draws no two category labels over each other                                                                                              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#chart` → `ChartAxisSchema`

### The axis contract holds on both bindings

A chart reaches its data one of three ways: a bare `xAxis`/`yAxis` field pair, a
`chartAggregate`, or a `series[]` array. The first two say what the value axis is
FOR; `series` says what the marks are. None of them changes what `yAxis` MEANS.

`label`, `format`, `scale` and `gridLines` are display configuration for the
value axis, and an author who writes them beside a `series` array is asking for
the same axis they would get without one. A chart that accepted those four keys
and drew the same picture whatever they said would make them decoration — which
is why each is pinned on the `series` binding above rather than only on the
field-pair binding that `APP-PAGES-CHART-007` … `011` cover.

`scale` is the sharpest of the four: a series spanning two orders of magnitude is
exactly the data a logarithmic axis exists to make readable, and on a linear axis
the small end collapses onto the baseline.

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-003: Series & Styling

**As a** developer,
**I want to** display multiple data series on the same chart with custom colors and stacking,
**so that** I can compare datasets visually within a single chart.

### Configuration

```yaml
pages:
  # Stacked bar chart with multiple series
  - name: sales-comparison
    path: /reports/sales
    components:
      - type: chart
        dataSource:
          table: sales
        chartType: bar
        xAxis:
          field: quarter
        series:
          - field: onlineRevenue
            label: Online
            color: '#3b82f6'
            stack: revenue
          - field: storeRevenue
            label: In-Store
            color: '#10b981'
            stack: revenue
          - field: wholesaleRevenue
            label: Wholesale
            color: '#f59e0b'
            stack: revenue

  # Area chart with fill opacity
  - name: traffic-chart
    path: /analytics/traffic
    components:
      - type: chart
        dataSource:
          table: traffic
        chartType: area
        xAxis:
          field: date
          format: date
        series:
          - field: organic
            label: Organic
            color: '#22c55e'
            fillOpacity: 0.3
          - field: paid
            label: Paid
            color: '#ef4444'
            fillOpacity: 0.3
```

### The series palette is a designed set of five, authorable slot by slot

What makes five categorical colours readable is that they are chosen together. Substituting an app's
`primary` into slot 1 would pull one series off that set, so no slot follows the brand colour.

**The contract:**

- **Every slot comes from the platform series palette**, index 0 included:
  shadcn's `--chart-1` … `--chart-5`, as the pinned registry snapshot declares
  them. A single-series chart is therefore on-brand with the SYSTEM, not with
  whatever `primary` happens to be. Under the default palette the five slots
  are achromatic lightness steps; an app that wants colour declares it.
  That the five slots stay mutually distinguishable is held by the palette
  itself, checked against the snapshot rather than by a rendered chart.
- **The five slots are author keys.** An app that wants its own series declares
  `design.colors['chart-N']`, which repaints `--chart-N` — explicit, one slot
  at a time, and it does not quietly move the other four.
- **The informational role is independent of the series palette.** `info` is
  not pointed at slot 1: the default series slots are greys, and an
  informational mark keeps its own colour rather than borrowing one from a
  chart.
- **An explicit `series[].color` is authoritative**, and accepts a theme token
  name as well as a hex, because that is what the schema already promises.
- **Resolution is keyed on series INDEX, never on declaration order.** Colouring
  one series must not repaint another; a "next unused colour" scheme would shift
  every colour after the one you touched.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                  | Status |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-012                 | `series` array renders multiple data series on the same chart                                                                                                              | ✅     |
| APP-PAGES-CHART-013                 | `color` uses theme tokens or explicit hex for each series                                                                                                                  | ✅     |
| APP-PAGES-CHART-014                 | `stack` groups series into stacked bar/area mode                                                                                                                           | ✅     |
| APP-PAGES-CHART-015                 | `label` provides series name for legend and tooltip                                                                                                                        | ✅     |
| APP-PAGES-CHART-016                 | `fillOpacity` controls area fill transparency (area/donut types)                                                                                                           | ✅     |
| APP-PAGES-CHART-025                 | A single-series chart paints series slot 1, not the app's `primary`                                                                                                        | ✅     |
| APP-PAGES-CHART-026                 | Five uncoloured series fill the five palette slots in order and stay mutually distinguishable                                                                              | ✅     |
| APP-PAGES-CHART-027                 | A series colour named as a theme token resolves to that token, not to a literal string                                                                                     | ✅     |
| APP-PAGES-CHART-028                 | An explicit hex is authoritative, and colouring one series never repaints another                                                                                          | ✅     |
| APP-PAGES-CHART-029                 | `design.colors.chart-1` repaints series slot 1 and only slot 1                                                                                                             | ✅     |
| APP-PAGES-CHART-SERIES-REGRESSION   | User can complete full series styling workflow                                                                                                                             | ✅     |
| APP-PAGES-CHART-048                 | On a chart with `chartAggregate`, one `series` entry names and colours the aggregated marks: the chart is drawn, in the series colour, with the series label in its legend | ✅     |
| APP-PAGES-CHART-049                 | A second `series` entry on a chart with `chartAggregate` is refused at boot, naming `series` and `chartAggregate`                                                          | ✅     |
| APP-PAGES-CHART-SERIES-REGRESSION-3 | An HR lead styles a headcount chart and is told when a series cannot draw                                                                                                  | [ ]    |
| APP-PAGES-CHART-058                 | A series `icon` is drawn before the series name in the legend; a series without one draws none                                                                             | ✅     |
| APP-PAGES-CHART-059                 | A series `color` given as `{ light, dark }` paints the light colour in the light scheme and the dark colour in the dark scheme                                             | ✅     |
| APP-PAGES-CHART-SERIES-REGRESSION-4 | A growth lead reads monthly sign-ups by channel, marked by icon and coloured for each scheme                                                                               | ✅     |

### E2E spec ID → file mapping

| Spec IDs                                      | File                                                            |
| --------------------------------------------- | --------------------------------------------------------------- |
| APP-PAGES-CHART-012 … `-016`, `-025` … `-029` | `specs/pages/data-components/data-chart/series-styling.spec.ts` |

### A series styles an aggregated chart (`-048`, `-049`)

Under `chartAggregate` there is one aggregated value per group, so `series` holds at most one entry and it names and colours that value; its `field` is not read. A second entry has nothing to draw and is refused at boot (DEC-192).

### Series icon and per-scheme colour

A series takes an `icon` (a Lucide name, drawn before the series name in the legend and the tooltip) and a `color` that is either a string, the same in both schemes, or `{ light, dark }`. Criteria 058 and 059 read colour as the computed fill of the drawn marks, which survives a change of drawing library.

A fragment of a page's `components`:

```yaml
- type: chart
  chartType: bar
  dataSource:
    table: signups
  xAxis:
    field: month
  series:
    - field: organic
      label: Organic
      icon: leaf
      color: { light: '#1d4ed8', dark: '#93c5fd' }
    - field: referral
      label: Referral
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/series/index.ts` → `ChartSeriesSchema`
- **Single-series renderers**: `src/presentation/islands/chart/category-charts.tsx` → `CategoryBarChart`, `CategoryLineChart` (palette slot 1 unless a category or `chartAggregate.color` names a colour)
- **Series-bound renderers**: `src/presentation/islands/chart/series-chart.tsx`, drawing through `src/presentation/islands/chart/cartesian-chart.tsx`
- **Multi-series palette**: `src/presentation/islands/chart/chart-config.ts` → `resolveSeriesColor()`, `seriesConfig()`
- **Legend swatch**: `src/presentation/islands/parts/chart-primitives.tsx` → `ChartLegendContent`
- **Theme tokens**: `src/infrastructure/css/theme/theme-generators.ts` → `COLOR_TO_SV_TOKEN`

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-004: Legend & Tooltip

**As a** developer,
**I want to** configure chart legend position and tooltip behavior,
**so that** users can identify data series and inspect individual data points.

### Configuration

```yaml
pages:
  - name: financial-report
    path: /reports/financial
    components:
      # Standalone chart
      - type: chart
        dataSource:
          table: sales
        chartType: line
        xAxis:
          field: month
        series:
          - field: revenue
            label: Revenue
          - field: expenses
            label: Expenses
        legend:
          position: bottom
          visible: true
        tooltip:
          format: '{label}: {value}'

      # Charts inside a grid layout (children nesting)
      - type: grid
        children:
          - type: chart
            dataSource:
              table: orders
            chartType: bar
            xAxis:
              field: quarter
            yAxis:
              field: revenue
            series:
              - field: revenue
                label: Revenue
            legend:
              position: top
              visible: true
            tooltip:
              format: '${value}'
            chartAggregate:
              function: sum
              field: revenue
              groupBy: quarter
```

### `legend.position` names a placement, and all four are placements

`LegendPositionSchema` accepts `top | bottom | left | right | none`. The four non-`none` values place
the legend on the named side of the plot area — vertical placements stack, horizontal ones sit beside
with the chips in a column. `none` renders no legend.

### `tooltip.format` belongs to the chart, not to one of its bindings

`ChartTooltipSchema` puts `tooltip.format` on the chart component itself, beside `chartType` and
`dataSource` — not inside `series`. An author who declares it on a chart gets a hover callout carrying
the interpolated template, whichever binding the chart uses to name its data: `series`,
`chartAggregate`, or a plain `xAxis`/`yAxis` pair. A chart that declares no `tooltip` gets no callout.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                  | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-CHART-017                 | `legend.position` top and bottom stack the legend above and below the plot; none removes it                                                | ✅     |
| APP-PAGES-CHART-018                 | Tooltip displays field values on data point hover                                                                                          | ✅     |
| APP-PAGES-CHART-019                 | `tooltip.format` customizes tooltip text template                                                                                          | ✅     |
| APP-PAGES-CHART-020                 | Clicking a legend item toggles the corresponding series visibility                                                                         | ✅     |
| APP-PAGES-CHART-031                 | `legend.position: left` places the legend beside the plot, on its left                                                                     | ✅     |
| APP-PAGES-CHART-032                 | `legend.position: right` places the legend beside the plot, on its right                                                                   | ✅     |
| APP-PAGES-CHART-087                 | Each legend toggle is a target at least 24px tall and wide in its own box, and the legend adds no scroll to the chart                      | ✅     |
| APP-PAGES-CHART-TOOLTIP-001         | A chart bound through `chartAggregate` renders its `tooltip.format` callout on bar hover                                                   | ✅     |
| APP-PAGES-CHART-TOOLTIP-002         | An aggregate-bound chart declaring no `tooltip` draws no callout on hover                                                                  | ✅     |
| APP-PAGES-CHART-LEGEND-REGRESSION   | User can complete full legend & tooltip workflow                                                                                           | ✅     |
| APP-PAGES-CHART-LEGEND-REGRESSION-2 | An author reads an aggregate-bound chart through its declared tooltip                                                                      | ⏳     |
| APP-PAGES-CHART-060                 | `tooltip.indicator` draws a dot by default, and a line or a dashed mark when asked                                                         | ✅     |
| APP-PAGES-CHART-061                 | `tooltip.hideLabel` drops the callout heading and `tooltip.hideIndicator` drops the indicator, while the series and its value stay         | ✅     |
| APP-PAGES-CHART-062                 | `tooltip.labelKey` takes the callout heading from a named field of the row instead of the axis value                                       | ✅     |
| APP-PAGES-CHART-063                 | `nameKey` names each slice from a named field of the row, in the tooltip and in the legend                                                 | ✅     |
| APP-PAGES-CHART-LEGEND-REGRESSION-3 | A sales director reads regional revenue and plan seats through callouts named in full                                                      | ✅     |
| APP-PAGES-CHART-064                 | A pie or a donut chart reads the hovered slice through its `tooltip.format` template                                                       | ✅     |
| APP-PAGES-CHART-065                 | A radar or a radial chart declaring a `tooltip` draws the callout naming the hovered category and its value; one declaring none draws none | ✅     |
| APP-PAGES-CHART-LEGEND-REGRESSION-4 | An analyst reads browser share and regional revenue through the callouts of round charts                                                   | ✅     |

### E2E spec ID → file mapping

| Spec IDs                                                                                       | File                                                            |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `APP-PAGES-CHART-017` … `-020`, `-031`, `-032`, `-087`, `APP-PAGES-CHART-TOOLTIP-001` … `-002` | `specs/pages/data-components/data-chart/legend-tooltip.spec.ts` |

### Tooltip indicator, hiding, and name keys

Each row of a callout is marked with an indicator: `tooltip.indicator: dot | line | dashed` (default `dot`). `hideLabel` and `hideIndicator` (default `false`) drop the heading or the indicator. `labelKey` and `nameKey` take the heading and the row names from named fields of the data rather than from the axis, and `legend.nameKey` does the same for the legend. Name keys matter when the axis holds a code: a chart keyed by `region_code` is read as "Île-de-France", not "IDF".

The callout is `[data-chart-tooltip]`, and each of its rows carries one `[data-indicator]` whose value is the indicator drawn (060–063).

A fragment of a page's `components`:

```yaml
- type: chart
  chartType: pie
  dataSource:
    table: plan_seats
  xAxis:
    field: plan_code
  yAxis:
    field: seats
  legend: { position: bottom, nameKey: plan_name }
  tooltip: { indicator: line, nameKey: plan_name }
```

### Tooltip on the round charts

Every cartesian mark — line, scatter, bar (stacked or not) and area — draws its declared `tooltip` through the one shared callout and reads `format`, `indicator`, `hideLabel`, `hideIndicator`, `labelKey` and `nameKey`. The round charts are held to the same contract. A pie or a donut declaring `tooltip.format` reads the hovered slice through the template: with `{label}: {value}`, hovering the Chrome slice of a browser-share pie reads exactly `Chrome: 42` (`-064`). A radar or a radial chart declaring a `tooltip` draws the same callout, naming the hovered category and its value, and one declaring none draws none (`-065`). A radar picks the hovered category by the pointer's angle from its centre and a radial chart by the pointer's distance from it, so a reader pointing along a spoke, or at an arc, reads that category.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/tooltip.ts` → `ChartTooltipSchema` (carries `format`; `chartFields` accepts `tooltip` beside `chartAggregate`)
- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/legend.ts` → `LegendPositionSchema`, `ChartLegendSchema`
- **Placement**: `src/presentation/islands/chart/chart-frame.tsx` → `ChartFrame`
- **Legend paint**: `src/presentation/design/chart-default-classes.ts` → the LEGEND and LEGENDCHIP parts; the legend and its swatches render through `src/presentation/islands/parts/chart-primitives.tsx` → `ChartLegendContent`
- **Forward the config**: `src/presentation/islands/chart/chart-canvas.tsx` → `ChartCanvas` passes `tooltip` to every route — `renderAggregatedChart`, `renderSeriesChart` and `renderAxisBoundChart` — so the aggregate-bound and category canvases receive it as well as the series-bound ones.
- **Draw the callout**: `src/presentation/islands/chart/category-charts.tsx` → `CategoryBarChart` arms the callout over the hovered category; `src/presentation/islands/chart/cartesian-chart.tsx` owns tooltip arming for every cartesian chart. There is one callout, `src/presentation/islands/parts/chart-primitives.tsx` → `ChartTooltipContent`: the format substitution and the `data-chart-tooltip` marker both live there.

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-005: Aggregate Functions

**As a** developer,
**I want to** apply aggregate functions and date grouping to chart data,
**so that** I can display summarized metrics like totals, averages, and counts grouped by time intervals.

### Configuration

```yaml
pages:
  # Monthly revenue summary
  - name: revenue-summary
    path: /reports/revenue-summary
    components:
      - type: chart
        dataSource:
          table: orders
        chartType: bar
        xAxis:
          field: createdAt
        chartAggregate:
          function: sum
          field: amount
          groupBy: createdAt
          interval: month

  # Average order value by category
  - name: order-averages
    path: /reports/order-averages
    components:
      - type: chart
        dataSource:
          table: orders
        chartType: bar
        xAxis:
          field: category
        chartAggregate:
          function: avg
          field: amount
          groupBy: category

  # Daily order count
  - name: daily-orders
    path: /reports/daily-orders
    components:
      - type: chart
        dataSource:
          table: orders
        chartType: line
        xAxis:
          field: createdAt
          format: date
        chartAggregate:
          function: count
          groupBy: createdAt
          interval: day
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                 | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-021                  | `aggregate.function` supports count, sum, avg, min, max                                                                                                                                   | ✅     |
| APP-PAGES-CHART-022                  | `aggregate.groupBy` groups records by the specified field                                                                                                                                 | ✅     |
| APP-PAGES-CHART-023                  | `aggregate.interval` groups dates by day, week, month, quarter, year                                                                                                                      | ✅     |
| APP-PAGES-CHART-024                  | The `count` aggregate function works without a field parameter: the chart renders its data line (the computed Y-axis values themselves are not asserted)                                  | ✅     |
| APP-PAGES-CHART-AGGREGATE-REGRESSION | User can complete full aggregate workflow                                                                                                                                                 | ✅     |
| APP-PAGES-CHART-082                  | A count chart with `bins: { width: 50 }` draws one bar per range from the smallest to the largest value, an empty range at zero, each bar keyed by its lower bound and named by its range | ✅     |
| APP-PAGES-CHART-083                  | A count chart with `bins: { count: 4 }` cuts the span from the smallest to the largest value into four equal ranges, the largest value counted in the last one                            | ✅     |
| APP-PAGES-CHART-084                  | A chart grouped by a field reads, per category, the number of different values of another field with `countDistinct` and the number of records leaving it empty with `countEmpty`         | ✅     |
| APP-PAGES-CHART-085                  | Bins on a field holding no number, bins beside `interval`, more than 100 bins by count, and `countDistinct` without a field are each refused when the config is read, naming the keys     | ✅     |
| APP-PAGES-CHART-086                  | A chart bound to a view asking `bins`, `countDistinct` or `countEmpty` is refused when the config is read, naming the view and saying to bind the table instead                           | ✅     |

### Distribution of a field: bins, distinct and empty counts (082–086)

A column-statistics panel shows how a number field is spread (a histogram) and, for any field, how many different values it holds and how many records leave it empty. The frequency chart of a category or a date, and the most and least frequent values, are a `count` chart grouped by the field (`order`, `limit`, `interval`); `bins` and the two counts cover the rest.

```yaml
components:
  - type: chart
    chartType: bar
    dataSource:
      table: expenses
    chartAggregate:
      function: count
      groupBy: amount
      bins:
        width: 50
  - type: chart
    chartType: bar
    dataSource:
      table: orders
    chartAggregate:
      function: countDistinct
      field: customer
      groupBy: region
```

The aggregate read cuts the field in SQL on both engines and answers every range between the smallest and the largest value, empty ones at zero (`API-TABLES-RECORDS-AGGREGATE-009` to `-013`, in the aggregate read's own story, hold the arithmetic, both engines and the per-reader refusal); the chart only draws what it is given. A range is closed below and open above (`[50, 100)`), except the last range of a cut by count, which holds the largest value. Records without a value are not drawn. `bins` cannot be combined with `interval`, `fillEmpty`, `limit` or `order`. `countDistinct` and `countEmpty` are chart and KPI functions only: a table footer keeps its five. Shape and reasons: DEC-1562.

**Bound to a view (086).** A chart bound to one of its table's views reads the view's records, not the aggregate read, because the aggregate read takes the table's rows and would count records the view leaves out. A page of records can neither cut a field into ranges nor count its values, so `bins`, `countDistinct` and `countEmpty` on a view-bound chart are refused when the config is read, naming the view and saying to bind the table, with a `dataSource.filter` for the subset, instead. Every other function works over a view.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#chart` → `ChartAggregateSchema` (`bins`; `ChartAggregateFunctionSchema` takes `countDistinct` and `countEmpty` through `AggregateDistinctEmptyFunctionSchema` in `shared-schemas.ts`)
- **Island**: `src/presentation/islands/chart/use-chart-aggregate.ts` sends `binWidth` or `binCount` and the function names, reads `bins` and `aggregations.countDistinct` / `countEmpty`; the bar labels are the ranges

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-SYSTEM-SOURCE: System Read Endpoint Series Data Source

**As a** developer,
**I want to** bind a `chart` to the rows of a named read endpoint (any `/api/admin/*`, `/api/analytics/*`, or system read route) instead of a declared database table,
**so that** I can visualize an operational time-series or roll-up — page-analytics over time, automation runs, a cross-domain breakdown — over an existing system endpoint without first modelling it as a `tables` entry.

### Overview

The `chart` `dataSource` is **discriminated**: it is either the original DB-table binding (`{ table, view?, filter?, sort? }`, cross-validated against `app.tables`, rendered by fetching `/api/tables/:t/records`) **or** a `system` read-endpoint binding (`{ system: { endpoint, rowsKey?, query? } }`). The two forms are mutually exclusive. Unlike the `kpi` system source — which reads ONE pre-computed scalar — the `chart` system source reads a **rows array** (it renders `series`/`xAxis` over many points), so its shape mirrors the `table` `dataSource.system` rows binding (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`).

When `dataSource.system` is present:

1. The chart **fetches `system.endpoint`** (merging `system.query` static params into the request) instead of `/api/tables/:t/records`. It reads the rows array at `rowsKey` (default `items`), normalizes `{ [rowsKey]: [...rows] }` to the chart's records, and renders the existing `series`/`xAxis`/`chartType` config over those rows. `dataSource.table` is **not required** and the `app.tables` cross-validation is **skipped** for a system source — the chart must NOT fall into the "missing `dataSource.table` binding" warning state.
2. `dataSource.system.query` static params are **merged into the endpoint request** (e.g. the analytics overview endpoint REQUIRES a `from`/`to`/`granularity` window — the static query carries it).
3. An endpoint that returns **zero rows** shows the existing empty state (`emptyMessage` / `ChartEmpty`), exactly as on the DB-table path.
4. The chart's **accessible-name / role behaviour is the same** as for a table-bound chart of the same `chartType` + `series` (a multi-series area chart renders `<svg role="img" aria-label="Area chart">` regardless of whether the rows came from a DB table or a system endpoint).
5. The normal `{ table }` DB-table binding is **completely unchanged** (it still fetches `/api/tables/:t/records` and renders over DB records).

Any Sovrium app config can bind a `chart` to a system read endpoint, page analytics over `/api/analytics/overview` for instance.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: audience-dashboard
    path: /audience
    components:
      # Multi-series area chart over an analytics endpoint's rows array.
      - type: chart
        dataSource:
          system:
            endpoint: /api/analytics/overview # required — the read endpoint path
            rowsKey: timeSeries # array key in the envelope (default 'items')
            query: # optional STATIC query params merged into the request
              from: '2020-01-01T00:00:00.000Z'
              to: '2035-01-01T00:00:00.000Z'
              granularity: day
        chartType: area
        xAxis:
          field: period
          format: date
        series:
          - field: pageViews
            label: Pages vues
          - field: uniqueVisitors
            label: Visiteurs uniques
          - field: sessions
            label: Sessions
        emptyMessage: No audience data yet
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                   | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-SYSTEM-001        | A system-source chart (no `dataSource.table`) boots and renders: `app.tables` cross-validation is skipped, no "missing table" warning                                                                                                       | ✅     |
| APP-PAGES-CHART-SYSTEM-002        | With `dataSource.system`, the chart fetches `system.endpoint`, reads rows at `rowsKey`, and renders series, never fetching `/api/tables/:t/records`                                                                                         | ✅     |
| APP-PAGES-CHART-SYSTEM-003        | `dataSource.system.query` static params are merged into the endpoint request (the required analytics window rides along)                                                                                                                    | ✅     |
| APP-PAGES-CHART-SYSTEM-004        | A multi-series system chart has the same accessible name/role as a table-bound chart of the same `chartType` + `series`                                                                                                                     | ✅     |
| APP-PAGES-CHART-SYSTEM-005        | An endpoint returning zero rows shows the existing `emptyMessage` (ChartEmpty), exactly as a DB-table chart with no records                                                                                                                 | ✅     |
| APP-PAGES-CHART-SYSTEM-006        | The existing `dataSource.table` binding still fetches `/api/tables/:t/records` and renders over DB records (discriminated-union regression)                                                                                                 | ✅     |
| APP-PAGES-CHART-SYSTEM-007        | A system-source chart whose read is refused (a reader the endpoint answers 404) or fails on the server (a 5xx) shows a plain notice ("Couldn’t load the chart.") and never the empty state, the response body, its error code or its status | ✅     |
| APP-PAGES-CHART-SYSTEM-REGRESSION | A system-source chart validates, fetches its endpoint with the static window, reads rows at `rowsKey` into series, shows the empty state on zero rows, leaves the DB-table binding intact, and words a refused read as a plain notice       | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                           | Spec file                                                                                |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| APP-PAGES-CHART-SYSTEM-001 .. -007 + -SYSTEM-REGRESSION | `specs/pages/data-components/data-chart/system-read-endpoint-series-data-source.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/data-source.ts` — the chart's own discriminated dataSource union, `{ table, view?, filter?, sort? }` or `{ system: { endpoint, rowsKey?, query? } }`
- **Island fetch + guard**: `src/presentation/islands/chart/chart-island.tsx`, beside `src/presentation/islands/chart/use-chart-records.ts` (table path)

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-ACCESSIBLE-NAME: Accessible Name

**As a** developer,
**I want to** give a `chart` a meaningful accessible name via its component-level `props['aria-label']`,
**so that** a screen-reader user hears the chart's PURPOSE (e.g. "Évolution de l'audience") instead of the generic per-type label "Area chart", exactly as a `table` already takes its accessible name from `props['aria-label']`.

### Overview

When `props['aria-label']` is set, it becomes the rendered SVG's accessible name, as a `table` takes its own; when omitted, the per-`chartType` default stands ("Area chart", "Bar chart", "Line chart").

```yaml
type: chart
props:
  aria-label: Évolution de l’audience # → <svg role="img" aria-label="Évolution de l’audience">
dataSource:
  system:
    endpoint: /api/analytics/overview
    rowsKey: timeSeries
chartType: area
xAxis: { field: period, format: date }
series:
  - { field: pageViews, label: Pages vues }
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                      | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-ACCESSIBLE-NAME-001        | A chart with `props['aria-label']` set renders `<svg role="img">` with THAT accessible name, overriding the per-`chartType` default            | ✅     |
| APP-PAGES-CHART-ACCESSIBLE-NAME-002        | A chart WITHOUT `props['aria-label']` keeps the existing per-`chartType` default accessible name (`"Area chart"`): additive, default unchanged | ✅     |
| APP-PAGES-CHART-ACCESSIBLE-NAME-REGRESSION | A chart honours `props['aria-label']` as its SVG accessible name when set, and falls back to the per-`chartType` default when omitted          | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                             | Spec file                                                        |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| APP-PAGES-CHART-ACCESSIBLE-NAME-001 .. -002 + -ACCESSIBLE-NAME-REGRESSION | `specs/pages/data-components/data-chart/accessible-name.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/modules/core.ts` — `coreFields.props` → `ComponentPropsSchema`, which accepts `aria-label`
- **Forwarding**: `extractChartProps` in `src/presentation/render/registry/island-chart-component.tsx`
- **Where the name is drawn**: `series-chart.tsx`, `category-charts.tsx` and `arc-chart.tsx` hold the per-type defaults, and `cartesian-chart.tsx` writes the name on the `<svg>`

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-EMPTY-STATE-REGION: Empty State Region

**As a** developer,
**I want to** give a `chart` a named `emptyState` region (an ARIA landmark role + accessible name + body title),
**so that** when the chart's data source returns no rows, a screen-reader user can navigate to a clearly named "no data" region (e.g. "Aucune donnée" / "Aucune visite sur la période") instead of an unnamed placeholder — and a config-driven dashboard can express a page-level empty state without a bespoke island.

### Overview

With an `emptyState`, a chart whose data source returns ZERO rows renders an accessible ARIA `region` (role + the configured accessible `name`) carrying the `title` body text, instead of the default unnamed placeholder. A chart WITHOUT `emptyState` keeps the plain `emptyMessage` (`APP-PAGES-CHART-SYSTEM-005`). The named region is **present-when-empty, absent-when-populated**: a chart with rows renders its normal `<svg role="img">` and no region.

```yaml
type: chart
dataSource:
  system:
    endpoint: /api/analytics/overview
    rowsKey: timeSeries
chartType: area
xAxis: { field: period, format: date }
series:
  - { field: pageViews, label: Pages vues }
emptyMessage: No audience data yet # unnamed fallback for charts WITHOUT emptyState
emptyState: # → <section role="region" aria-label="Aucune donnée"> … </section> on zero rows
  role: region
  name: Aucune donnée # accessible name (aria-label) of the empty region
  title: Aucune visite sur la période # body text inside the region
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                              | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-EMPTY-STATE-001        | A system-bound chart with `emptyState` whose endpoint returns ZERO rows renders a `role="region"` with the configured accessible `name` + `title`, replacing the default unnamed empty | ✅     |
| APP-PAGES-CHART-EMPTY-STATE-002        | The SAME chart whose endpoint returns POPULATED rows renders the normal chart SVG and NO empty region (present-when-empty, absent-when-populated)                                      | ✅     |
| APP-PAGES-CHART-EMPTY-STATE-003        | A chart whose `emptyState` declares a `description` draws it as a guidance line under the title, inside the named region                                                               | ✅     |
| APP-PAGES-CHART-EMPTY-STATE-REGRESSION | A chart with `emptyState` shows a named `role="region"` on zero rows and renders the normal SVG with no region when populated                                                          | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                     | Spec file                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| APP-PAGES-CHART-EMPTY-STATE-001 .. -003 + -EMPTY-STATE-REGRESSION | `specs/pages/data-components/data-chart/empty-state-region.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/index.ts` — the optional `emptyState` field on `chartFields`: `{ role: 'region', name, title?, description? }`
- **Rendering**: `src/presentation/islands/parts/view-states.tsx` → `ViewEmpty` with its `region` prop; `ChartEmptyStateConfig` lives in `src/presentation/islands/chart/chart-skeleton.tsx`

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-SHAPES: Chart Shapes

**As a** developer,
**I want to** get the mark I asked for when I set `chartType` to `pie`, `donut` or `scatter`,
**so that** a proportion reads as a proportion and a correlation reads as a cloud of points, instead of a bar or line chart.

### Overview

Each `chartType` draws its own mark. An attribute such as `data-chart-type` is copied off the config, so it cannot prove which mark was drawn; these specs read the shape:

- A `pie` slice is an SVG `<path>` carrying `data-arc-key="<category>"`, one per category, addressable by key exactly as a bar is by `data-bar-key` and a line vertex by `data-point-key`. Its `d` carries an elliptical-arc command.
- A `donut` slice is the same arc with a hole, observable in the path data: an arc generator with `innerRadius: 0` sweeps the outer edge and closes through the centre (one arc command), while a non-zero inner radius sweeps out and then back along the inner edge (two).
- A `scatter` series is point marks and nothing joining them: `g[data-series-field]` holds `circle[data-point-key]` vertices and zero `<path>` elements.

```yaml
type: chart
dataSource: { table: sales }
chartType: pie # → arcs, one per category — not bars
xAxis: { field: channel }
yAxis: { field: amount }
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                         | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CHART-SHAPE-001           | A pie chart draws one addressable arc per category, not bars                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-CHART-SHAPE-002           | A donut chart draws arcs with an inner radius, a pie draws arcs without one                                                                                                                                                                                                       | ✅     |
| APP-PAGES-CHART-SHAPE-003           | A scatter chart draws its points unjoined, while a line chart joins them                                                                                                                                                                                                          | ✅     |
| APP-PAGES-CHART-SHAPE-004           | An axis-bound line chart draws a line, not bars                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CHART-SHAPES-REGRESSION   | Each declared chartType draws its own mark rather than falling back to bars or lines                                                                                                                                                                                              | ✅     |
| APP-PAGES-CHART-SHAPE-005           | A line or area chart over a single point draws that point as a visible dot, addressable by its key, so a first measurement is seen                                                                                                                                                | ✅     |
| APP-PAGES-CHART-SHAPES-REGRESSION-2 | An uptime page sees its very first measurement as a point on a line and on an area (split regression)                                                                                                                                                                             | ✅     |
| APP-PAGES-CHART-SHAPE-006           | A chart with a `height` draws its plot that many pixels tall at every width, where a chart without one grows with its width                                                                                                                                                       | ✅     |
| APP-PAGES-CHART-SHAPE-007           | `chartVariant: strip` draws the marks with no axis, tick label, grid line or legend, keeps the tooltip, and names the chart by its label and its total                                                                                                                            | ✅     |
| APP-PAGES-CHART-SHAPE-008           | `barColor` paints exactly the bars whose record matches its rule in the rule's tone, the rest in the series colour                                                                                                                                                                | ✅     |
| APP-PAGES-CHART-SHAPE-009           | A chart declaring none of `height`, `chartVariant` or `barColor` draws its defaults: axes, ticks, one series colour, a height that follows the width                                                                                                                              | ✅     |
| APP-PAGES-CHART-SHAPE-010           | On the default theme a bar in the `success` or `warning` tone paints that status in its readable `-fg` ink, never its `-solid` fill, and a bar in the `error` tone paints the destructive role; when the app declares `design.colors.success`, its success bars paint that colour | ✅     |

### A single point is drawn as a dot (`-005`, DEC-466)

A line needs two points to draw a segment and an area two to close a shape. A chart holding one point — the first minute of an uptime monitor — draws that point as a `circle[data-point-key]`, on a line and on an area alike.

### A compact chart: a height, the marks alone, bars coloured by record (`-006` .. `-009`)

A health header draws 24 hourly bars, 32 px tall, and a strip of the last 30 uptime checks beside its KPIs. `height` fixes the plot height in pixels (the width stays fluid); `chartVariant: strip` drops the axes, ticks, grid and legend and keeps the tooltip and an accessible name. `barColor` reuses the grammar a grid already speaks — a `when` naming a field and its operators, as an action's `visibleWhen` does, and a `tone` from the `cellStyle` vocabulary (`success`, `warning`, `error`, `muted`) — rather than a new colour rule. There are no named heights: no design token exists for them, and a pixel number says the same.

```yaml
pages:
  - name: health
    path: /health
    components:
      - type: chart
        props: { aria-label: Last 30 checks }
        dataSource: { table: checks }
        chartType: bar
        height: 32
        chartVariant: strip
        xAxis: { field: checked_at, scale: time }
        series: [{ field: latency_ms, label: Latency }]
        barColor:
          - when: { field: ok, eq: false }
            tone: error
```

### E2E spec ID → file mapping

| Spec ID range                                                                | Spec file                                                     |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| APP-PAGES-CHART-SHAPE-001 .. -009 + -SHAPES-REGRESSION, -SHAPES-REGRESSION-2 | `specs/pages/data-components/data-chart/chart-shapes.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/index.ts` → `ChartTypeSchema`
- **Arcs**: `src/presentation/islands/chart/arc-chart.tsx` → `ArcChart`, recharts' `Pie` with `innerRadius: 0` for a pie and a non-zero fraction of the outer radius for a donut; each slice's `<path>` carries `data-arc-key` set to its category value
- **Scatter**: a mark of `src/presentation/islands/chart/series-chart.tsx` → `SeriesChart`, drawn by `cartesian-marks.tsx`

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-FIELD-OPTIONS: Field Options

**As a** developer,
**I want to** have a chart grouped by a select field follow that field — its option order, its option colours, its currency,
**so that** a pipeline chart reads like the pipeline: stages in funnel order, each in the colour the rest of the app gives it, amounts in euros.

### Overview

A chart that aggregates records by a `single-select` or `status` field draws one mark per option, and
follows that field:

- **Order.** The categories come in the order the options are declared, so a sales funnel reads
  Prospect, Qualified, Proposal, Won, Lost.
- **Colour.** Every bar, and every donut slice, takes the `color` its option declares, so a stage has
  the same colour on the kanban board and on the chart beside it.
- **Legend.** A donut aggregated by a field lists one legend entry per slice.
- **Currency.** A `format: currency` value axis prints the plotted field's currency.

`chartAggregate.order` makes the order explicit when the default is not wanted: `option` (the field's
declared order), `label` (the category names), `value-asc` or `value-desc` (the aggregated value). The
default is `option` when the grouping field declares options and `label` otherwise.

```yaml
tables:
  - name: deals
    fields:
      - name: stage
        type: single-select
        options:
          - { value: Prospect, color: '#94A3B8' }
          - { value: Qualified, color: '#3B82F6' }
          - { value: Proposal, color: '#A855F7' }
          - { value: Won, color: '#10B981' }
          - { value: Lost, color: '#EF4444' }
      - { name: value, type: currency, currency: EUR, precision: 0 }
pages:
  - name: Pipeline
    path: /pipeline
    components:
      - type: chart
        chartType: bar
        dataSource: { table: deals }
        chartAggregate: { function: sum, field: value, groupBy: stage } # order: option by default
        yAxis: { field: value, format: currency } # €10,000, not $10000
      - type: chart
        chartType: donut
        dataSource: { table: deals }
        chartAggregate: { function: sum, field: value, groupBy: stage, order: value-desc }
        legend: { position: bottom } # one entry per stage, in its colour
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                            | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-CHART-039                  | A chart grouped by a select field draws its categories in the declared option order                                                                                                  | ✅     |
| APP-PAGES-CHART-040                  | `order: value-desc` ranks the categories by their value, and `order: label` by their names                                                                                           | ✅     |
| APP-PAGES-CHART-041                  | Validate refuses a category `order` it does not know and names the four it accepts                                                                                                   | ✅     |
| APP-PAGES-CHART-042                  | A currency value axis prints the field currency in compact amounts (`€10K`)                                                                                                          | ✅     |
| APP-PAGES-CHART-043                  | Each bar of a select-grouped chart takes the colour its option declares                                                                                                              | ✅     |
| APP-PAGES-CHART-044                  | Each donut slice of a select-grouped chart takes the colour its option declares                                                                                                      | ✅     |
| APP-PAGES-CHART-045                  | A donut legend lists one entry per slice with the slice label and colour                                                                                                             | ✅     |
| APP-PAGES-CHART-OPTIONS-REGRESSION   | A sales lead reads the pipeline chart in funnel order, stage colours and euros                                                                                                       | ✅     |
| APP-PAGES-CHART-046                  | A chart grouped by a `user` field names each bar by the account, not by its id                                                                                                       | ✅     |
| APP-PAGES-CHART-047                  | A chart grouped by a relationship with a `displayField` names each bar by the related row                                                                                            | ✅     |
| APP-PAGES-CHART-OPTIONS-REGRESSION-2 | A sales lead reads the workload chart by owner and by company name                                                                                                                   | [ ]    |
| APP-PAGES-CHART-OPTIONS-REGRESSION-3 | A sales lead reads the pipeline value axis in compact euros                                                                                                                          | [ ]    |
| APP-PAGES-CHART-077                  | A chart grouped by an `integer` field draws its categories counting up (`2, 8, 9, 10`) under `order: label` and by default, while a text field holding numerals keeps the text order | ✅     |
| APP-PAGES-CHART-078                  | A chart grouped by a `decimal` or a `rating` field draws its categories counting up by their value, and a record with no value adds no category                                      | ✅     |

A chart grouped by a `user` field or a relationship reads the labels its records carry under `_display` (DEC-175, `-046`, `-047`). The category key stays the stored value — so two accounts sharing a name stay two bars — and the label drawn on the axis, in the tooltip and in a donut legend is the `_display` label.

### E2E spec ID → file mapping

| Spec ID range                                                                      | Spec file                                                      |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| APP-PAGES-CHART-039 .. -047, -077, -078 + -CHART-OPTIONS-REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-chart/field-options.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts` — `chartAggregate.order` (`option | label | value-asc | value-desc`), optional, with no schema default — the default depends on the grouping field and is decided at render.
- **The island is told the field.** The `chart` builder in `src/presentation/render/props/type-specific-props-builder.ts` forwards the chart config only, and `extractChartProps` (`src/presentation/render/registry/island-chart-component.tsx`) passes it on. The server knows `app.tables`, so it resolves the grouping field's options (`value`, `label`, `color`, in declared order) and the plotted field's currency display (`currency`, `precision`, `symbolPosition`, `thousandsSeparator`) and forwards them as island props — the pattern the `table` builder already follows with its resolved `fieldMeta`.
- **Order.** `aggregateRecords` (`src/presentation/islands/chart/chart-aggregate.ts`) takes the resolved order and the option list. Options with no records draw nothing; a value outside the declared options sorts after them.
- **Colour.** The single-series bar chart (`category-charts.tsx` → `CategoryBarChart`) and the pie and donut (`arc-chart.tsx` → `ArcChart`) colour each category through `categoryConfig` (`chart-config.ts`), which prefers the option `color` for the category's key and falls back to the palette.
- **Legend.** The legend (`ChartLegendContent` in `src/presentation/islands/parts/chart-primitives.tsx`, placed by `chart-frame.tsx`) lists series; a pie or donut with a legend declared lists its slices instead — one entry per category, the option label, the slice colour.
- **Currency.** `formatAxisValue` / `formatAxisLabel` (`chart-format.ts`) take the plotted field's currency display and the page language, and go through `formatCurrencyValue` (`src/domain/kernel/format/currency-format.ts`) — the one currency formatter the grid, its totals and the kanban footer share.

---

## Coverage Summary

| User Story                                             | Title                                   | Spec Count | Status |
| ------------------------------------------------------ | --------------------------------------- | ---------- | ------ |
| US-PAGES-CHART-001                                     | Basic Chart                             | 15         | ✅     |
| US-PAGES-CHART-002                                     | Axis & Labels                           | 20         | ✅     |
| US-PAGES-CHART-003                                     | Series & Styling                        | 14         | ✅     |
| US-PAGES-CHART-004                                     | Legend & Tooltip                        | 15         | ✅     |
| US-PAGES-CHART-005                                     | Aggregate Functions                     | 9          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-CHART-SYSTEM-SOURCE      | System Read Endpoint Series Data Source | 8          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-CHART-ACCESSIBLE-NAME    | Accessible Name                         | 3          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-CHART-EMPTY-STATE-REGION | Empty State Region                      | 4          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-CHART-SHAPES             | Chart Shapes                            | 10         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-CHART-FIELD-OPTIONS      | Field Options                           | 11         | ✅     |
| **Total**                                              |                                         | **109**    |        |

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-AGGREGATE-COLOR: Aggregate color and data labels

**As a** developer,
**I want to** colour an aggregate chart's one series and turn a donut's slice labels off,
**so that** a chart matches the page's accent and a legend-led donut is not labelled twice.

### Overview

An aggregate chart declares no `series`, so `chartAggregate.color` carries its colour; `dataLabels: false` keeps slice labels off a pie or donut.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                               | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CHART-AGGREGATE-COLOR-001        | An aggregate bar chart paints every bar in its `chartAggregate` colour, and one without it keeps the palette's                                          | ✅     |
| APP-CHART-AGGREGATE-COLOR-002        | `dataLabels: false` keeps the slice labels off a donut whose legend still names every slice, and a donut without it keeps them                          | ✅     |
| APP-CHART-AGGREGATE-COLOR-003        | A coloured aggregate bar chart keeps the aggregate drawing: its month axis, its currency axis and no series legend                                      | ✅     |
| APP-CHART-AGGREGATE-COLOR-REGRESSION | A spend review paints its bars in a declared colour and keeps slice labels off a legend-led donut                                                       | ✅     |
| APP-CHART-AGGREGATE-COLOR-004        | A bar chart with `dataLabels: true` writes each bar's value just above its end, formatted as its tooltip formats it; a bar chart without it writes none | ✅     |
| APP-CHART-AGGREGATE-COLOR-005        | A stacked bar chart with `dataLabels: true` writes each segment's value inside the segment, and none in a segment too thin to hold it                   | ✅     |
| APP-CHART-AGGREGATE-COLOR-006        | A value written inside a stacked segment is drawn in the foreground colour over a halo of the background colour, whatever the segment's colour          | ✅     |
| APP-CHART-AGGREGATE-COLOR-007        | A bar chart gives its values to assistive technology as a table named as the chart is, hidden on screen                                                 | ✅     |

> **Readable on any fill, and to a screen reader (DEC-1841 Amendment 1).** A value inside a segment is the foreground colour over a background halo. A bar, line or area chart also gives its values as a hidden table named as the chart is; the polar charts do not.

> **Values on the bars (DEC-1841).** A bar chart reads `dataLabels` too, off by default: each bar writes its value at its end, formatted as its tooltip is, in the foreground colour against the chart's ground; a stacked segment writes its own inside it when it can hold it.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts` (`ChartAggregateSchema.color`), `src/domain/models/app/pages/components/component-types/data/chart/fields.ts` (`dataLabels`)
- **Island**: `src/presentation/islands/chart/` (bar fill, pie and donut labels)

### E2E spec ID → file mapping

| Spec ID range                                | Spec file                                                                        |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| APP-CHART-AGGREGATE-COLOR-001 .. -REGRESSION | `specs/pages/data-components/data-chart/aggregate-color-and-data-labels.spec.ts` |

---

## US-PAGES-DATA-COMPONENTS-DATA-CHART-PERCENTILES: Percentiles and sub-day intervals

**As a** developer building an operations dashboard,
**I want to** chart the 95th percentile of a duration per category, and a figure per hour or per minute over a recent window,
**so that** a performance page shows the slow tail of each route and an uptime page draws response time over the last hour.

### Overview

`chartAggregate.function` takes `p50`, `p75`, `p90`, `p95` and `p99`, and `chartAggregate.interval` takes `hour` and `minute`, as the aggregate read does (`US-RECORDS-API-AGGREGATE-PERCENTILES`), which the chart reads its groups from. A percentile is interpolated between the two nearest values, so 11 latencies from 10 to 110 ms have a p95 of 105 ms on SQLite and on PostgreSQL. An hour or minute bucket is a UTC hour or minute, keyed by its first instant (`2026-10-09T14:00:00.000Z`), and only buckets holding a record are drawn. A minute chart reads a bounded window: a filter such as `$now-1h` keeps it under the aggregate read's 500 groups.

A table footer has no percentile: it sums or averages the rows on screen, which is not a population a percentile describes.

### Configuration

```yaml
pages:
  - name: performance
    path: /performance
    components:
      - type: chart
        chartType: bar
        dataSource:
          table: transactions
        chartAggregate:
          function: p95
          field: duration_ms
          groupBy: route
        tooltip:
          format: '{label}: p95 {value} ms'
  - name: uptime
    path: /uptime
    components:
      - type: chart
        chartType: line
        dataSource:
          table: checks
          filter:
            - { field: checked_at, operator: gte, value: $now-1h }
        chartAggregate:
          function: avg
          field: latency_ms
          groupBy: checked_at
          interval: minute
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                     | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-CHART-PERCENTILE-001          | A bar chart of p95 per route draws one bar per route, and its tooltip reads the interpolated 95th percentile of that route                                                                                                                    | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-002          | An hour interval draws one point per UTC hour holding records, keyed by the first instant of the hour, where a day interval draws one                                                                                                         | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-003          | A minute interval over a `$now-1h` filter draws one point per minute of the last hour holding a check, and none for an older check                                                                                                            | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-REGRESSION   | An operator reads the slow tail of each route and the response time of the last hour, minute by minute                                                                                                                                        | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-004          | With `xAxis.format: date`, an hour or minute bucket's tick reads as its time of day (`15:00`) in the operator timezone, never as the bucket's raw instant, on a line, a series line and a series bar                                          | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-005          | When the buckets of a sub-day chart span more than one day, each tick names its day and month beside the time                                                                                                                                 | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-REGRESSION-2 | An operator reads hourly charts by the time of day on her own clock, with the day named across midnight (split regression)                                                                                                                    | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-006          | With `chartAggregate.fillEmpty`, an hourly chart over a `$now-24h` filter draws all 24 hours of the window, the empty ones at zero with a tooltip reading 0                                                                                   | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-007          | With `xAxis.scale: time` each bucket sits at its instant, so a gap in time is a gap on the axis, and the ticks are evenly spaced instants rather than one per bucket                                                                          | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-008          | Without `fillEmpty` or a time scale an hourly bar chart draws only the hours holding records, one category apart                                                                                                                              | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-009          | `fillEmpty` with a minute interval over `$now-7d` is refused when the config is read, naming the interval and the 500-bucket ceiling                                                                                                          | ✅     |
| APP-PAGES-DATA-CHART-PERCENTILE-010          | With `chartAggregate.fillEmpty` and a `month` interval over a `date` field and no range filter, a chart draws every month from the first to the last holding data (January to April for deals in January and April), the empty months at zero | ✅     |

### A sub-day bucket is labelled by its time (`-004`, `-005`, DEC-466)

With `xAxis.format: date`, a key carrying a time of day reads as that time on a 24-hour clock in the operator timezone (`SOVRIUM_TIMEZONE`, which the page carries as `<html data-timezone>`) — `15:00` for 13:00 UTC in Paris in October. When the keys span more than one day in that zone, every tick also names its day and short month in the page language. A day or month bucket keeps its own labelling. Pointers: `formatAxisLabel` / `monthKeyLabeller` in `src/presentation/islands/chart/chart-format.ts`, the X tick of `CategoryLineChart` in `category-charts.tsx` and of `categoryAxisElement` in `cartesian-axes.tsx`, and `renderStyledAggregate` in `chart-aggregate-canvas.tsx`, which forwards `xAxis.format`.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/chart/aggregate.ts` (`ChartAggregateFunctionSchema` takes the five percentiles through the shared `AggregatePercentileFunctionSchema`; `ChartDateIntervalSchema` takes `hour` and `minute`)
- **Island**: `src/presentation/islands/chart/use-chart-aggregate.ts` sends `field:p95` and reads `aggregations.p95`; `bucketDate` in `src/presentation/islands/chart/chart-aggregate.ts` keys `hour` and `minute` by the bucket's ISO instant; a chart that groups in the browser (by a user or a relationship) computes the percentile the same way, interpolated
- **Decision**: DEC-463

### E2E spec ID → file mapping

| Spec ID range                                                            | Spec file                                                                          |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| APP-PAGES-DATA-CHART-PERCENTILE-001 .. -010 + -REGRESSION, -REGRESSION-2 | `specs/pages/data-components/data-chart/percentiles-and-sub-day-intervals.spec.ts` |
