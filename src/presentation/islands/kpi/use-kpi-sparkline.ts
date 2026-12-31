/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { aggregateReadUrl, fetchBatchedRead } from '@/presentation/islands/runtime/batched-read'
import { seededQueryOptions } from '@/presentation/islands/runtime/seed-page-data'
import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import { figureReads, usePlannedQuery } from '../runtime/planned-query'
import { retryFaultsOnly } from '../runtime/read-failure'
import { computeSparklineSeries, type KpiSparklineConfig } from './kpi-compute'
import { buildFilterParam, type KpiRecordsDataSource } from './use-kpi-records'
import type { TableRecord } from '../runtime/types'

/**
 * A KPI's sparkline from ONE grouped aggregate read: the sum of its field per
 * bucket of its date field, over every record its binding admits, ordered by
 * bucket. The same series a page of records reduced in the browser drew, with
 * no page cap, and the read the page's data block can answer.
 */

/** One bucket of the grouped aggregate read, as a sparkline reads it. */
interface SparklineGroup {
  readonly name: string | null
  readonly aggregations?: Readonly<Record<string, unknown>>
}

/** The series, oldest bucket first: each bucket's sum, a bucket with no value skipped. */
const seriesOf = (body: unknown): readonly number[] =>
  (((body as { readonly groups?: readonly SparklineGroup[] }).groups ?? []) as SparklineGroup[])
    .filter((group): group is SparklineGroup & { name: string } => typeof group.name === 'string')
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map((group) => Number(group.aggregations?.['sum']))
    .filter((value) => Number.isFinite(value))

/** The query of a sparkline's grouped read: its filter, its sum, its buckets, its view. */
const sparklineQuery = (
  config: KpiSparklineConfig,
  filter: string | undefined,
  extra: Readonly<Record<string, string>>,
  view: string | undefined
): Readonly<Record<string, string>> => ({
  ...extra,
  ...(filter === undefined ? {} : { filter }),
  aggregate: `${config.field}:sum`,
  groupBy: config.groupBy,
  interval: config.interval,
  ...(view === undefined ? {} : { view }),
})

const fetchSeries = async (address: string, signal: AbortSignal) => {
  const res = await fetchBatchedRead(address, signal)
  if (!res.ok) {
    throw new Error(`Failed to aggregate records: ${String(res.status)}`, {
      cause: { status: res.status },
    })
  }
  return seriesOf(await res.json())
}

/**
 * The sparkline's series, read once per question and shared by every tile
 * asking it. Pass no data source or no config to leave it idle.
 */
export function useKpiSparkline(
  dataSource: KpiRecordsDataSource | undefined,
  config: KpiSparklineConfig | undefined
) {
  const shared = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  const read = sparklineReadOf(dataSource, config, shared)
  const address = read && aggregateReadUrl(read.table, read.query)
  return usePlannedQuery({
    queryKey: ['kpi-sparkline', read?.table, dataSource?.view, read?.query],
    meta: figureReads(dataSource),
    enabled: address !== undefined,
    retry: retryFaultsOnly,
    queryFn: ({ signal }) => fetchSeries(address ?? '', signal),
    // The page's data block answers the series when the plan did.
    ...seededQueryOptions(address, seriesOf),
  })
}

/** The table and query of a sparkline's grouped read, once it knows its question. */
const sparklineReadOf = (
  dataSource: KpiRecordsDataSource | undefined,
  config: KpiSparklineConfig | undefined,
  shared: ReturnType<typeof useLazySharedFilter>
) =>
  dataSource?.table === undefined || config === undefined || !shared.ready
    ? undefined
    : {
        table: dataSource.table,
        query: sparklineQuery(config, shared.filterParam, shared.extraParams, dataSource.view),
      }

/**
 * A tile's sparkline: from one grouped aggregate read when the server resolved
 * that both its figure and its sparkline can be read so, else reduced from the
 * records the tile reads (`readsRecords`). `seriesOf` answers `undefined` for a
 * tile with no sparkline.
 */
export function useTileSparkline(
  source: KpiRecordsDataSource,
  config: KpiSparklineConfig | undefined,
  resolved: { readonly aggregateRead?: boolean; readonly sparklineRead?: boolean }
): {
  readonly readsRecords: boolean
  readonly seriesOf: (rows: readonly TableRecord[]) => readonly number[] | undefined
} {
  const grouped = resolved.sparklineRead === true && resolved.aggregateRead === true
  const series = useKpiSparkline(grouped ? source : undefined, config)
  return {
    readsRecords: config !== undefined && !grouped,
    seriesOf: (rows) => {
      if (config === undefined) return undefined
      return grouped ? series.data : computeSparklineSeries(rows, config)
    },
  }
}
