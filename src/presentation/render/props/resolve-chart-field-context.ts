/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type CurrencyDisplayOptions } from '@/domain/kernel/format/currency-format'
import { minMaxKindOf } from '@/domain/models/app/tables/min-max-order-service'
import { declaredCurrencyOf } from '@/domain/models/app/tables/record-text-plan-service'
import { CURRENCY_DISPLAY_KEYS } from '@/domain/models/app/tables/rollup-currency-service'
import {
  optionLabel,
  optionValue,
  type SelectOptionLike,
} from '@/domain/models/app/tables/select-option'
import type { ComponentOfType } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

/**
 * What a chart or a KPI needs to know about the fields it names, resolved from
 * `app.tables` on the server — the islands receive records, never the schema.
 *
 * Deliberately narrow: only the grouping field's options and the plotted
 * field's currency display travel, never the table's whole field metadata, so
 * the island props of a dashboard full of charts stay small.
 */

/** One declared option of a grouping field, as the chart island reads it. */
export interface ChartCategoryOptionInput {
  readonly value: string
  readonly label: string
  readonly color?: string
}

/** The field types whose declared options give a chart its category order. */
const OPTION_ORDERED_TYPES: ReadonlySet<string> = new Set(['single-select', 'status'])

type TableField = Tables[number]['fields'][number]
type ChartComponent = ComponentOfType<'chart'>
type KpiComponent = ComponentOfType<'kpi'>

const findField = (table: Tables[number], name: string | undefined): TableField | undefined =>
  name === undefined ? undefined : table.fields.find((field) => field.name === name)

/**
 * The declared options of a `single-select` or `status` grouping field, in
 * declared order, each with its label and colour; `undefined` for any other
 * field, which keeps its categories sorted by name.
 */
export function resolveCategoryOptions(
  table: Tables[number],
  fieldName: string | undefined
): readonly ChartCategoryOptionInput[] | undefined {
  const field = findField(table, fieldName)
  if (!field || !OPTION_ORDERED_TYPES.has(field.type)) return undefined
  if (!('options' in field) || !Array.isArray(field.options)) return undefined
  const options = (field.options as readonly SelectOptionLike[]).map((option) => {
    const color = typeof option === 'string' ? undefined : option.color
    return {
      value: optionValue(option),
      label: optionLabel(option),
      ...(color === undefined ? {} : { color }),
    }
  })
  return options.length > 0 ? options : undefined
}

/**
 * The currency display a field declares — its code, precision and the
 * separators it names — or `undefined` when it declares no currency.
 */
export function resolveValueCurrency(
  table: Tables[number],
  fieldName: string | undefined,
  tables: Tables
): CurrencyDisplayOptions | undefined {
  // ONE rule with the page export (`record-text-plan-service.ts`): a currency
  // field's keys, a declared code, a SUM / AVG / MIN / MAX rollup of a currency field.
  return declaredCurrencyOf(table, fieldName, tables)
}

/** The chart's category field: the aggregate's grouping, else the X axis. */
const chartCategoryField = (component: ChartComponent): string | undefined =>
  component.chartAggregate?.groupBy ?? component.xAxis?.field

/**
 * The chart's plotted field: the aggregated field (none for a count, which
 * plots a number of records rather than an amount), else the Y axis.
 */
const chartValueField = (component: ChartComponent): string | undefined =>
  component.chartAggregate === undefined
    ? component.yAxis?.field
    : component.chartAggregate.function === 'count'
      ? undefined
      : component.chartAggregate.field

/** Two currency displays that print the same tick. */
const sameCurrency = (a: CurrencyDisplayOptions, b: CurrencyDisplayOptions): boolean =>
  CURRENCY_DISPLAY_KEYS.every((key) => a[key] === b[key])

/**
 * The currency a series-bound chart's ONE value axis can print: the display
 * every series' field declares, when they all declare the same one. A series
 * over a plain number field, or two series in different currencies, leave the
 * axis without a field currency — one axis cannot name two.
 */
function resolveSeriesCurrency(
  table: Tables[number],
  series: NonNullable<ChartComponent['series']>,
  tables: Tables
): CurrencyDisplayOptions | undefined {
  const displays = series.map((entry) => resolveValueCurrency(table, entry.field, tables))
  const [first] = displays
  if (first === undefined) return undefined
  return displays.every((display) => display !== undefined && sameCurrency(display, first))
    ? first
    : undefined
}

/** Both halves of a chart's field context, from its source table. */
export function resolveChartFieldContext(
  table: Tables[number],
  component: ChartComponent,
  tables: Tables
): {
  readonly categoryOptions: readonly ChartCategoryOptionInput[] | undefined
  readonly valueCurrency: CurrencyDisplayOptions | undefined
  readonly numericCategories?: true
} {
  return {
    categoryOptions: resolveCategoryOptions(table, chartCategoryField(component)),
    valueCurrency: resolveValueCurrency(table, chartValueField(component), tables),
    ...(groupsByNumber(tables, table, component) && { numericCategories: true as const }),
  }
}

/**
 * Whether the chart's categories are numbers — it groups, unbucketed, by a
 * number field (an integer, a decimal, a rating…) — so that ordering them by
 * name counts up (2, 8, 9, 10) rather than comparing text (10, 2, 8, 9). The
 * field's type decides: a text field holding numerals keeps the text order.
 */
const groupsByNumber = (
  tables: Tables,
  table: Tables[number],
  component: ChartComponent
): boolean => {
  const field = chartCategoryField(component)
  return (
    field !== undefined &&
    component.chartAggregate?.interval === undefined &&
    minMaxKindOf({ tables }, table.name, field) === 'number'
  )
}

/**
 * Field types whose chart categories are named by a label the records read
 * carries beside the stored key (an account's name, a related row's display
 * field). The aggregate read answers the keys alone, so a chart grouped by one
 * keeps reading records.
 */
const LABELLED_TYPES: ReadonlySet<string> = new Set([
  'user',
  'created-by',
  'updated-by',
  'deleted-by',
  'relationship',
])

/**
 * A figure the aggregate read answers as the island draws it: a count, a value
 * count of any field (only that read can answer one), or a number.
 */
const numericFigure = (
  tables: Tables,
  tableName: string,
  aggregate: { readonly function: string; readonly field?: string }
): boolean =>
  aggregate.function === 'count' ||
  aggregate.function === 'countDistinct' ||
  aggregate.function === 'countEmpty' ||
  (aggregate.field !== undefined &&
    minMaxKindOf({ tables }, tableName, aggregate.field) === 'number')

/**
 * Whether a chart's figures can come from ONE aggregate read
 * (`GET /api/tables/:t/aggregate`) instead of a page of records: it aggregates,
 * over a number (or counts), grouped by a field the read can name — a calendar
 * bucket only over a date. A chart bound to a view asks it of the view (`?view=`),
 * over every record the view returns, with the view's own read grant.
 */
export function resolveChartAggregateRead(
  tables: Tables,
  table: Tables[number],
  component: ChartComponent
): boolean {
  const aggregate = component.chartAggregate
  if (aggregate === undefined) return false
  const field = findField(table, aggregate.groupBy)
  if (field === undefined || LABELLED_TYPES.has(field.type)) return false
  if (!numericFigure(tables, table.name, aggregate)) return false
  if (aggregate.interval === undefined) return true
  const kind = minMaxKindOf({ tables }, table.name, aggregate.groupBy)
  // An hour or a minute buckets a datetime only: a date holds no time of day.
  if (aggregate.interval === 'hour' || aggregate.interval === 'minute') return kind === 'date-time'
  return kind === 'date' || kind === 'date-time'
}

/**
 * Whether a KPI's figure can come from one aggregate read: a count, a ratio
 * (two counts), or a number. A KPI bound to a view asks it of the view
 * (`?view=`), over every record the view returns.
 */
export const resolveKpiAggregateRead = (
  tables: Tables,
  table: Tables[number],
  component: KpiComponent
): boolean => {
  const aggregate = component.kpiAggregate ?? { function: 'count' }
  return aggregate.function === 'ratio' || numericFigure(tables, table.name, aggregate)
}

/**
 * Whether a KPI's sparkline can come from one grouped aggregate read (the sum
 * of its field per bucket of its date field) instead of a page of records: its
 * field holds numbers and its grouping field dates, over the table itself.
 */
export const resolveKpiSparklineRead = (
  tables: Tables,
  table: Tables[number],
  component: KpiComponent
): boolean => {
  const { sparkline } = component
  if (sparkline === undefined) return false
  if (minMaxKindOf({ tables }, table.name, sparkline.field) !== 'number') return false
  const kind = minMaxKindOf({ tables }, table.name, sparkline.groupBy)
  return kind === 'date' || kind === 'date-time'
}

/** A KPI's aggregated field's currency display (none for a count). */
export function resolveKpiValueCurrency(
  table: Tables[number],
  component: KpiComponent,
  tables: Tables
): CurrencyDisplayOptions | undefined {
  const aggregate = component.kpiAggregate
  if (aggregate === undefined || aggregate.function === 'count') return undefined
  return resolveValueCurrency(table, aggregate.field, tables)
}

/**
 * The field context of a chart or a KPI, from its source table. A
 * series-bound chart takes no category options — its series carry their own
 * colours — and its axis currency is the one its series' fields share; a KPI
 * takes only its aggregated field's currency.
 */
export function resolveFigureFieldContext(
  figure:
    | { readonly type: 'chart'; readonly component: ChartComponent }
    | {
        readonly type: 'kpi'
        readonly component: KpiComponent
      },
  table: Tables[number],
  tables: Tables
): {
  readonly categoryOptions?: readonly ChartCategoryOptionInput[]
  readonly valueCurrency?: CurrencyDisplayOptions
  readonly numericCategories?: true
  readonly aggregateRead?: boolean
  readonly sparklineRead?: boolean
} {
  if (figure.type === 'kpi') {
    return {
      valueCurrency: resolveKpiValueCurrency(table, figure.component, tables),
      aggregateRead: resolveKpiAggregateRead(tables, table, figure.component),
      sparklineRead: resolveKpiSparklineRead(tables, table, figure.component),
    }
  }
  const { series } = figure.component
  const aggregateRead = resolveChartAggregateRead(tables, table, figure.component)
  if (series !== undefined && series.length > 0) {
    return { valueCurrency: resolveSeriesCurrency(table, series, tables), aggregateRead }
  }
  return { ...resolveChartFieldContext(table, figure.component, tables), aggregateRead }
}

/**
 * {@link resolveFigureFieldContext} for a component known only by its type
 * literal: naming the branch here is what makes a renamed chart or KPI key fail
 * the typecheck above.
 */
export const resolveFigureInputsFor = (
  type: 'chart' | 'kpi',
  component: unknown,
  table: Tables[number],
  tables: Tables
): ReturnType<typeof resolveFigureFieldContext> =>
  resolveFigureFieldContext(
    type === 'chart'
      ? { type, component: component as ChartComponent }
      : { type, component: component as KpiComponent },
    table,
    tables
  )
