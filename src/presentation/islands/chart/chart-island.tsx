/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import { ShapedChartCanvas, type ChartShapeProps } from './chart-shape-canvas'
import {
  ChartFailure,
  ChartLoading,
  ChartMissingAxes,
  ChartMissingTable,
  ChartNothing,
  type ChartEmptyStateConfig,
} from './chart-skeleton'
import { chartAggregateOverGroups, useChartAggregate } from './use-chart-aggregate'
import { useChartReadState } from './use-chart-read-state'
import { useChartRecords } from './use-chart-records'
import { useChartSystemRecords } from './use-chart-system-records'
import type { TableRecord } from '../runtime/types'
import type { ChartAggregateConfig, ChartCategoryOption } from './chart-aggregate'
import type {
  ChartAxisConfig,
  ChartLegendConfig,
  ChartTooltipConfig,
  ChartType,
} from './chart-canvas-types'
import type { ChartSeriesConfig } from './chart-series-shared'
import type { CurrencyDisplayOptions } from '@/domain/kernel/format/currency-format'
import type { ChartSystemSource } from '@/domain/models/app/pages/components/component-types/data/chart'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { ReactElement } from 'react'

/** DB-table chart binding (unchanged): series rendered over `/api/tables/:t/records`. */
interface ChartTableSource {
  readonly table: string
  readonly view?: string
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
}

/**
 * Chart data source — discriminated: a DB table (`{ table, ... }`, series over
 * DB rows) OR a system read endpoint (`{ system: {...} }`, series over the
 * endpoint's rows at `rowsKey`).
 */
type ChartDataSourceProp = ChartTableSource | { readonly system: ChartSystemSource }

interface ChartIslandProps extends ChartShapeProps {
  readonly uiStrings?: Readonly<Record<string, string>>
  readonly dataSource?: ChartDataSourceProp
  readonly chartType?: ChartType
  readonly xAxis?: ChartAxisConfig
  readonly yAxis?: ChartAxisConfig
  readonly series?: readonly ChartSeriesConfig[]
  readonly legend?: ChartLegendConfig
  readonly tooltip?: ChartTooltipConfig
  readonly chartAggregate?: ChartAggregateConfig
  readonly emptyMessage?: string
  /**
   * Operator-set accessible name for the rendered `<svg role="img">` (forwarded
   * from `props['aria-label']`); overrides the per-`chartType` default when set,
   * otherwise each canvas keeps its existing default (an additive override).
   */
  readonly ariaLabel?: string
  /**
   * Optional NAMED empty-state region: when set, the zero-rows branch renders an
   * accessible `role="region"` landmark (name + title) instead of the unnamed
   * default empty placeholder (purely additive — absent keeps the plain empty).
   */
  readonly emptyState?: ChartEmptyStateConfig
  /** The grouping field's declared options, resolved server-side (see `ChartFieldContext`). */
  readonly categoryOptions?: readonly ChartCategoryOption[]
  /** The plotted field's currency display, resolved server-side. */
  readonly valueCurrency?: CurrencyDisplayOptions
  /** The groups come from one aggregate read (resolved server-side); else from a page of records. */
  readonly aggregateRead?: boolean
  readonly dataLabels?: boolean
}

/**
 * Chart island — client-side data-bound visualisation entry point.
 *
 * Foundational implementation covers the bar chart used by [internal ref] / basic
 * chart specs. Other chart types (line/area/pie/donut/scatter) and the
 * aggregation/series/legend stories layer on top in subsequent specs.
 *
 * The island contract:
 * - Names the missing binding (`ChartMissingTable`) if no `dataSource.table` is configured.
 * - Returns `ChartLoading` while the records query is in flight.
 * - Returns `ChartFailure` on fetch failure.
 * - Returns `ChartNothing` (with `emptyMessage`) when zero records come back.
 * - Otherwise renders a recharts SVG chart of the requested `chartType`.
 *
 * The island host names the chart (`data-component="chart"`) once, whatever
 * branch is drawn inside it.
 */
interface ChartGuardResult {
  readonly element?: ReactElement
}

/**
 * True when the chart still needs explicit `xAxis`/`yAxis` field bindings.
 * Charts with a `chartAggregate` derive both axes from the aggregate config
 * (`groupBy` -> X, aggregated value -> Y), and charts that declare a `series`
 * array derive Y from each series field — so axis bindings are optional in
 * both cases.
 */
function isMissingAxes(args: {
  readonly xAxis: ChartIslandProps['xAxis']
  readonly yAxis: ChartIslandProps['yAxis']
  readonly chartAggregate: ChartIslandProps['chartAggregate']
  readonly series: ChartIslandProps['series']
}): boolean {
  if (args.chartAggregate) return false
  if (args.series && args.series.length > 0) return !args.xAxis?.field
  return !args.xAxis?.field || !args.yAxis?.field
}

/** Narrowing guard: is this data source the system read-endpoint variant? */
function isSystemSource(
  dataSource: ChartDataSourceProp | undefined
): dataSource is { readonly system: ChartSystemSource } {
  return Boolean(dataSource && 'system' in dataSource && dataSource.system)
}

/** The early-exit ladder: an `element` short-circuits rendering (keeps the parent simple). */
function evaluateChartGuards(args: {
  readonly dataSource: ChartIslandProps['dataSource']
  readonly xAxis: ChartIslandProps['xAxis']
  readonly yAxis: ChartIslandProps['yAxis']
  readonly chartAggregate: ChartIslandProps['chartAggregate']
  readonly series: ChartIslandProps['series']
  readonly emptyMessage: string | undefined
  readonly emptyState: ChartIslandProps['emptyState']
  readonly isLoading: boolean
  readonly strings: ChartIslandProps['uiStrings']
  readonly isError: boolean
  readonly error: unknown
  readonly onRetry: () => void
  readonly records: readonly unknown[]
}): ChartGuardResult {
  // A system source has no declared table — the `app.tables` cross-validation /
  // missing-table guard is SKIPPED entirely; rows come from the endpoint instead.
  const hasTable = isSystemSource(args.dataSource) || Boolean(args.dataSource?.table)
  if (!hasTable)
    return {
      element: <ChartMissingTable strings={args.strings} />,
    }
  if (args.isLoading) return { element: <ChartLoading {...args} /> }
  if (args.isError) return { element: <ChartFailure {...args} /> }
  if (args.records.length === 0) return { element: <ChartNothing {...args} /> }
  if (isMissingAxes(args))
    return {
      element: <ChartMissingAxes strings={args.strings} />,
    }
  return {}
}

/** The read result shared by both chart bindings (records + query status). */
interface ChartData {
  readonly records: readonly TableRecord[]
  readonly isLoading: boolean
  readonly isError: boolean
  readonly error: unknown
  readonly onRetry: () => void
}

/**
 * Discriminates the chart data source and reads its records: a system read
 * endpoint reads rows at `rowsKey` from `system.endpoint`; a DB table fetches
 * `/api/tables/:t/records`. Both hooks are called unconditionally (hook rules)
 * and gated internally via `enabled`, so only the active binding issues a fetch.
 */
function useChartData(
  dataSource: ChartIslandProps['dataSource'],
  aggregate: ChartAggregateConfig | undefined
): ChartData {
  const usesSystemSource = isSystemSource(dataSource)
  const systemSource = usesSystemSource ? dataSource.system : undefined
  const tableSource = usesSystemSource ? undefined : dataSource

  const systemQuery = useChartSystemRecords(systemSource)
  const groupQuery = useChartAggregate(aggregate === undefined ? undefined : tableSource, aggregate)
  const tableQuery = useChartRecords(aggregate === undefined ? tableSource : undefined)
  const active = usesSystemSource ? systemQuery : aggregate === undefined ? tableQuery : groupQuery
  const { data, isLoading, isError, error, refetch } = active
  return { records: data?.records ?? [], isLoading, isError, error, onRetry: () => void refetch() }
}

export default function ChartIsland(props: ChartIslandProps): ReactElement {
  const {
    dataSource,
    chartType,
    xAxis,
    yAxis,
    series,
    legend,
    tooltip,
    chartAggregate,
    emptyMessage,
    emptyState,
    ariaLabel: accessibleName,
    categoryOptions,
    valueCurrency,
    aggregateRead,
    dataLabels,
    uiStrings,
  } = props
  // The database groups when the server says it can: over the table, or over the
  // view a chart is bound to (`?view=`), with the view's own read grant.
  const readAggregate = aggregateRead === true ? chartAggregate : undefined
  const data = useChartData(dataSource, readAggregate)
  const { records, isLoading, isError } = data
  useChartReadState(dataSource, { records, isLoading, isError })
  const fields = useMemo(
    () => ({ categoryOptions, valueCurrency, dataLabels }),
    [categoryOptions, valueCurrency, dataLabels]
  )
  const guard = evaluateChartGuards({
    ...data,
    dataSource,
    xAxis,
    yAxis,
    chartAggregate,
    series,
    emptyMessage,
    emptyState,
    strings: uiStrings,
  })
  if (guard.element) return guard.element

  return (
    <ShapedChartCanvas
      shape={props}
      records={records}
      chartType={chartType}
      xAxis={xAxis}
      yAxis={yAxis}
      series={series}
      legend={legend}
      tooltip={tooltip}
      chartAggregate={readAggregate ? chartAggregateOverGroups(readAggregate) : chartAggregate}
      accessibleName={accessibleName}
      fields={fields}
    />
  )
}
