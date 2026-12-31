# recharts - Charts

## Overview

**Package**: `recharts`
**Version**: 3.11.3
**Purpose**: The chart engine behind the `chart` component: bar, line, area, scatter, pie and donut, drawn through shadcn/ui's `chart` anatomy (ADR-045 D3)
**Full Reference**: https://recharts.github.io/en-US/api (shadcn's chart anatomy: https://ui.shadcn.com/docs/components/chart)
**License**: MIT

The pin is **exact** (`3.11.1`, no caret): the payload ceiling below is a measurement of this
version, and a minor bump re-measures it. recharts replaced visx in the shadcn parity P7 chart
swap; the six `@visx/*` packages left `package.json` in the same series.

## Why recharts

- **It is what shadcn's chart is built on.** ADR-045 makes shadcn/ui the design system; its
  `chart` component is a thin anatomy (`ChartContainer`, `ChartTooltipContent`,
  `ChartLegendContent`, `ChartConfig`) over recharts. Taking recharts is taking that anatomy as
  shadcn ships it rather than re-deriving it over another engine.
- **Declarative marks, custom shapes.** Every mark accepts a `shape` render prop, which is how
  Sovrium keeps the `data-*` hooks its specs and its accessibility twin address (below).
- **The cost is size.** recharts 3 bundles its own redux toolkit, immer and the victory-vendor d3
  modules. It is therefore **lazy-only**: it never reaches the eager closure (see Payload).

## Where it is used

| File (under `src/presentation/islands/`)                                                | Role                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `parts/chart-primitives.tsx`                                                            | The adapted shadcn `chart` file: `ChartConfig`, `ChartContainer`, `ChartTooltipContent`, `ChartLegendContent`. Carries the shadcn MIT notice; its row is in `scripts/baselines/shadcn-provenance.json` |
| `chart/chart-config.ts`                                                                 | `CHART_PALETTE` (five `ChartConfig` entries, `var(--chart-1..5)`), series keys, colour resolution                                                                                                      |
| `chart/cartesian-chart.tsx`, `cartesian-marks.tsx`, `cartesian-axes.tsx`                | `ComposedChart` with `Bar`, `Line`, `Area`, `Scatter`, `XAxis`, `YAxis`, `CartesianGrid`                                                                                                               |
| `chart/arc-chart.tsx`                                                                   | `PieChart` with `Pie` and `Sector` (pie, donut)                                                                                                                                                        |
| `chart/value-axis.ts`                                                                   | The value axis's `domain` and `ticks`, computed rather than left to recharts                                                                                                                           |
| `chart/cartesian-rows.ts`, `category-charts.tsx`, `series-chart.tsx`, `chart-frame.tsx` | Row shaping, the category and series charts, the card and its legend                                                                                                                                   |

Nothing outside the chart island imports `recharts`. The graph island draws its own SVG (its
edge path is a four-line local generator: d3-shape's `linkHorizontal`, reachable through
recharts' victory-vendor, measured 15,524 B against the local 11,566 B).

## Sovrium patterns

### ChartConfig keyed by position

A chart names its series in a `ChartConfig`. Entries are keyed by **position**
(`series-0`, `category-2`), never by the field or the category value: a key becomes a CSS
variable name, and neither a category value (`GET /api/orders`) nor a field named after a theme
role (`primary`) is safe there; the second would shadow the theme's own `--color-primary`.

### `--color-<key>` on the container's `style`

`ChartContainer` scopes one `--color-<key>` per entry, and every mark paints
`var(--color-<key>)`. Upstream writes those variables into a `<style>` element; Sovrium sets them
on the container's `style` instead, because an entry's colour can come from the app config
(`series[].color`, an option's colour) and a declaration set through `style` cannot be closed
early by the value it carries. Upstream's light/dark `theme` entries need the stylesheet form and
are not carried.

The palette slots are shadcn's `--chart-1..5`; `design.colors['chart-N']` repaints a slot.
`Chart Palette Drift` holds the chart island to naming every slot.

### Custom shapes carry the `data-*` hooks

recharts passes `data-*` through `Rectangle`, `Sector` and grid lines, but not through a line's
root `<g>`, and its default shapes carry no row identity. Every mark is therefore drawn through a
`shape` prop:

| Mark                  | Element                        | Hook                                                                       |
| --------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| Bar                   | `<rect>`                       | `data-bar-key` (its category, or category and series), `data-series-field` |
| Point (line, scatter) | `<circle>`                     | `data-point-key`                                                           |
| Line                  | `<g>` wrapping `LineDrawShape` | `data-series-field`                                                        |
| Slice (pie, donut)    | `<path>`                       | `data-arc-key`                                                             |

Drawn values are stored under a prefixed `dataKey` (`plot:<field>`), so a series field named
`key` or `label` cannot clobber the row's own props.

### Explicit value-axis ticks

recharts would choose its own ticks, and it splits `[0, 7000]` into quarters, which a currency
axis prints as `€1.75K`. `chart/value-axis.ts` computes d3's round steps over a domain rounded out
to the next step and hands `YAxis` an explicit `domain` and `ticks`, so an axis reads the same as
before the port. A logarithmic axis starts one decade below the smallest positive value and
labels every power of ten in its span.

### Animations off

Every mark sets `isAnimationActive={false}`. A chart in an operational surface does not animate
its data in, and an animating mark is a moving target for a spec.

## Payload

Measured by `Island Payload Budget` (`bun run scripts/drift/check-island-payload-budget.ts --table`),
2026-10-13, Bun 1.4.3:

| Measure              | Before (visx) | After (recharts) | Ceiling   |
| -------------------- | ------------- | ---------------- | --------- |
| Eager closure (code) | 260,300 B     | 260,300 B        | 261,000 B |
| `chart-island` mount | 106,499 B     | 520,049 B        | 599,000 B |
| `graph-island` mount | 16,757 B      | 11,566 B         | 19,000 B  |

The chart island's mount reaches both `ComposedChart` and `PieChart`, so most of the library is in
that closure by design. `recharts` is a row of `LAZY_ONLY_LIBRARIES`
(`scripts/lib/drift/lazy-only-libraries.ts`, markers `recharts-wrapper`, `recharts-surface`): a
recharts module on the eager path fails the gate.

Re-measured 2026-11-24 at 3.11.1: the `chart-island` mount is **640,601 B** (572,255 B at 3.10.1,
+68,346 B of recharts' own code, its dependency list unchanged), and its ceiling was raised to
737,000 B by the table's formula on a user ruling. The eager closure did not move.

## Common pitfalls

- **The clipPath rect comes first.** Every cartesian chart emits
  `<defs><clipPath><rect/></clipPath></defs>` as the first child of its `<svg>`. A spec that
  reads `svg rect` and takes `.first()` gets that hidden rect. Address bars by
  `rect[data-bar-key]`, points by `circle[data-point-key]`, slices by `path[data-arc-key]`.
- **Leaving the ticks to recharts** changes every axis label (see above).
- **Importing `recharts` outside the chart island** pulls its redux/immer/d3 stack into another
  island's mount. For a one-off shape, write the arithmetic.
- **Writing the `--color-<key>` variables into a `<style>` element**, as upstream does, lets a
  config-supplied colour close the declaration.

## References

- recharts API: https://recharts.github.io/en-US/api
- shadcn/ui chart: https://ui.shadcn.com/docs/components/chart
- `docs/infrastructure/ui/shadcn.md` (the registry snapshot, copied vs depended-on)
- ADR-045 (`docs/architecture/decisions/045-shadcn-as-the-design-system.md`)
