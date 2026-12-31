/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { usableLocale } from '@/domain/kernel/format/usable-locale'
import { aggregateReadUrl, fetchBatchedRead } from '@/presentation/islands/runtime/batched-read'
import { seededQueryOptions } from '@/presentation/islands/runtime/seed-page-data'
import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import { useLiveRefresh } from '../hooks/use-realtime-subscription'
import { resolvePageLocale } from '../runtime/page-locale'
import { figureReads, usePlannedQuery } from '../runtime/planned-query'
import { retryFaultsOnly } from '../runtime/read-failure'
import { buildFilterParam, type ChartRecordsDataSource } from './use-chart-records'
import type { TableRecord } from '../runtime/types'
import type { ChartAggregateConfig } from './chart-aggregate'

/** The row field a counted group's figure travels in — never a table field. */
const COUNT_FIELD = '__count'

interface AggregateGroup {
  readonly name: string | null
  readonly count: number
  readonly aggregations?: Readonly<Record<string, unknown>>
}

/** What the aggregate read answers a chart: its groups, and how it cut a binned field. */
interface AggregateAnswer {
  readonly groups: readonly AggregateGroup[]
  readonly binWidth?: number
}

/** The aggregate read's `aggregate` parameter for a chart; none for a count. */
const aggregateParam = (config: ChartAggregateConfig): string | undefined =>
  config.function === 'count' || config.field === undefined
    ? undefined
    : `${config.field}:${config.function}`

/**
 * The chart's own aggregate, restated over one row per group: a sum, an
 * average, a minimum, a maximum or a percentile of one value is that value, so the canvas
 * reduces the rows to the figures the database computed; a count becomes the
 * sum of each group's count.
 */
export const chartAggregateOverGroups = (config: ChartAggregateConfig): ChartAggregateConfig => {
  if (config.function === 'count') return { ...config, function: 'sum', field: COUNT_FIELD }
  // A value count of one group is the number the database counted: summed alone, itself.
  return config.function === 'countDistinct' || config.function === 'countEmpty'
    ? { ...config, function: 'sum' }
    : config
}

/** A range's name on the axis: its two bounds in the page language (`1,000–1,500`). */
const rangeLabel = (start: string, width: number): string => {
  const { format } = new Intl.NumberFormat(usableLocale(resolvePageLocale()))
  const low = Number(start)
  return `${format(low)}–${format(Number((low + width).toFixed(9)))}`
}

/** One row per group, carrying the group's name under the grouping field and its figure. */
const groupRows = (
  { groups, binWidth }: AggregateAnswer,
  config: ChartAggregateConfig
): readonly TableRecord[] =>
  groups
    // An empty value groups as `''`; a chart draws no category for a record without one.
    .filter((group) => group.name !== null && group.name !== '')
    .flatMap((group) => {
      const figure =
        config.function === 'count' ? group.count : group.aggregations?.[config.function]
      // A figure over no values (a percentile, an average) is `null`: nothing to draw, never a 0.
      const value = figure === null ? Number.NaN : Number(figure)
      if (!Number.isFinite(value)) return []
      const field = config.function === 'count' ? COUNT_FIELD : (config.field ?? COUNT_FIELD)
      // A range keeps its lower bound as its key and is named by its bounds.
      const display =
        binWidth === undefined
          ? {}
          : { _display: { [config.groupBy]: rangeLabel(group.name!, binWidth) } }
      return [{ [config.groupBy]: group.name, [field]: value, ...display } as TableRecord]
    })

/** The aggregate read's query string for a chart's question. */
const aggregateQuery = (
  config: ChartAggregateConfig,
  filterParam: string | undefined,
  extraParams: Readonly<Record<string, string>>,
  view: string | undefined
): Readonly<Record<string, string>> => {
  const figure = aggregateParam(config)
  return {
    ...extraParams,
    ...(view === undefined ? {} : { view }),
    ...(filterParam === undefined ? {} : { filter: filterParam }),
    ...(figure === undefined ? {} : { aggregate: figure }),
    groupBy: config.groupBy,
    ...(config.interval === undefined ? {} : { interval: config.interval }),
    ...(config.bins === undefined
      ? {}
      : 'width' in config.bins
        ? { binWidth: String(config.bins.width) }
        : { binCount: String(config.bins.count) }),
  }
}

/** Ask the aggregate read; a refusal is thrown with its status, as TanStack Query expects. */
/** A grouped aggregate's answer, as the chart keeps it. */
const groupsOf = (body: unknown): AggregateAnswer => {
  const json = body as {
    readonly groups?: readonly AggregateGroup[]
    readonly bins?: { readonly width: number | null }
  }
  const binWidth = json.bins?.width ?? undefined
  return { groups: json.groups ?? [], ...(binWidth === undefined ? {} : { binWidth }) }
}

const fetchGroups = async (
  table: string,
  query: Readonly<Record<string, string>>,
  signal: AbortSignal
): Promise<AggregateAnswer> => {
  const res = await fetchBatchedRead(aggregateReadUrl(table, query), signal)
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Failed to aggregate records: ${String(res.status)} ${body}`, {
      cause: { status: res.status, retryAfter: res.headers.get('retry-after') },
    })
  }
  return groupsOf(await res.json())
}

/** The address of a chart's first read, once it knows its question. */
const seedAddress = (
  table: string | undefined,
  query: Readonly<Record<string, string>> | undefined
): string | undefined =>
  table === undefined || query === undefined ? undefined : aggregateReadUrl(table, query)

/**
 * A chart's groups from ONE aggregate read (`GET /api/tables/:t/aggregate`)
 * over every matching record, instead of the first page of records grouped in
 * the browser — one request per distinct question, shared by every widget
 * asking it. Pass no data source to leave it idle.
 */
export function useChartAggregate(
  dataSource: ChartRecordsDataSource | undefined,
  config: ChartAggregateConfig | undefined
) {
  const shared = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  const { filterParam, extraParams } = shared
  // A chart bound to a view groups the view's rows, read with its own grant (`?view=`).
  const query = config && aggregateQuery(config, filterParam, extraParams, dataSource?.view)
  const table = dataSource?.table

  const read = usePlannedQuery({
    // The key names the question, not the widget: two widgets asking it share one request.
    queryKey: ['table-aggregate', table, query],
    meta: figureReads(dataSource),
    enabled: table !== undefined && query !== undefined && shared.ready,
    // A refusal (a spent read budget) is an answer: the chart's Retry, and the
    // page's one re-ask, ask again, never the query client's backoff.
    retry: retryFaultsOnly,
    queryFn: ({ signal }) =>
      table === undefined || query === undefined
        ? Promise.resolve({ groups: [] })
        : fetchGroups(table, query, signal),
    select: (answer: AggregateAnswer) => ({
      records: config === undefined ? [] : groupRows(answer, config),
    }),
    // The page's data block answers the chart's first read when the plan did.
    ...seededQueryOptions(shared.ready ? seedAddress(table, query) : undefined, groupsOf),
  })
  // A write naming the chart re-asks the same aggregate read; never rows.
  useLiveRefresh(dataSource, read.refetch)
  return read
}
