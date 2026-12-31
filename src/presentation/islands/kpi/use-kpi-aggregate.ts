/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback } from 'react'
import {
  aggregateKpi,
  type KpiAggregateConfig,
} from '@/domain/models/app/pages/components/component-types/data/kpi/kpi-figure-service'
import { settledReadState } from '@/domain/models/app/pages/read-state-gate-service'
import { aggregateReadUrl, fetchBatchedRead } from '@/presentation/islands/runtime/batched-read'
import { seededQueryOptions } from '@/presentation/islands/runtime/seed-page-data'
import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import { useReadState } from '../hooks/use-read-state'
import { useLiveRefresh } from '../hooks/use-realtime-subscription'
import { figureReads, usePlannedQuery } from '../runtime/planned-query'
import { retryFaultsOnly } from '../runtime/read-failure'
import { buildFilterParam, useKpiRecords, type KpiRecordsDataSource } from './use-kpi-records'

/** The aggregate read's `aggregate` parameter for a KPI; none for a count, which the read always answers. */
const aggregateParam = (aggregate: KpiAggregateConfig): string | undefined =>
  aggregate.function === 'count' || aggregate.field === undefined
    ? undefined
    : `${aggregate.field}:${aggregate.function}`

/** The aggregate read's answer, as far as a KPI reads it. */
interface AggregateAnswer {
  readonly aggregations?: Readonly<Record<string, unknown>>
  readonly ratio?: {
    readonly numerator: number
    readonly denominator: number
    readonly percent: number | null
  }
}

/**
 * A figure: its metric — a ratio's is `null` over an empty denominator, no
 * figure rather than `0` — and the caption a ratio draws under it.
 */
interface KpiFigure {
  readonly metric: number | null
  readonly caption?: string
}

const EMPTY_RATIO: NonNullable<AggregateAnswer['ratio']> = {
  numerator: 0,
  denominator: 0,
  percent: null,
}

/**
 * The figure a KPI shows, read off the aggregate read's answer: `0` over no
 * values, but no figure for an average or a percentile over none; for a ratio, its percentage — `null` over an empty denominator —
 * and its two counts as the `x / y` caption.
 */
const figureOf = (
  answer: AggregateAnswer | undefined,
  aggregate: KpiAggregateConfig
): KpiFigure => {
  if (aggregate.function === 'ratio') return ratioFigure(answer?.ratio, aggregate.caption)
  const figure = answer?.aggregations?.[aggregate.function]
  // An average or a percentile over no values is no figure — the neutral dash — never a 0.
  if (figure === null && (aggregate.function === 'avg' || aggregate.function.startsWith('p')))
    return { metric: null }
  const value = Number(figure)
  return { metric: Number.isFinite(value) ? value : 0 }
}

/**
 * A ratio's percentage, or `null` before any answer, and its footer: the
 * author's sentence with the two counts in place of every `{numerator}` and
 * `{denominator}`, the bare `3 / 8` when none is written, nothing for `false`.
 */
const ratioFigure = (
  ratio = EMPTY_RATIO,
  caption: string | false = '{numerator} / {denominator}'
): KpiFigure =>
  caption === false
    ? { metric: ratio.percent }
    : {
        metric: ratio.percent,
        caption: caption.replace(
          /\{(numerator|denominator)\}/g,
          (_, side: 'numerator' | 'denominator') => String(ratio[side])
        ),
      }

/** The aggregate read's `numerator` and `denominator` parameters for a ratio KPI. */
const ratioQuery = (aggregate: KpiAggregateConfig): Readonly<Record<string, string>> => {
  const numerator = buildFilterParam(aggregate.numerator?.filter)
  const denominator = buildFilterParam(aggregate.denominator?.filter)
  return aggregate.function === 'ratio' && numerator !== undefined && denominator !== undefined
    ? { numerator, denominator }
    : {}
}

/**
 * Ask the aggregate read — of the view, for a KPI bound to one, over every row
 * the view returns; a signed-out visitor's refusal reads as no figure (GAP-I1).
 */
/** The address of a figure's aggregate read: its query, and its view when it reads one. */
const figureAddress = (
  table: string,
  view: string | undefined,
  query: Readonly<Record<string, string>>
): string => aggregateReadUrl(table, view === undefined ? query : { ...query, view })

/** The address of a figure's first read, once it knows its table. */
const seedAddress = (
  table: string | undefined,
  view: string | undefined,
  query: Readonly<Record<string, string>>
): string | undefined => (table === undefined ? undefined : figureAddress(table, view, query))

const fetchAggregations = async (
  table: string,
  view: string | undefined,
  query: Readonly<Record<string, string>>,
  signal: AbortSignal
): Promise<AggregateAnswer | undefined> => {
  const res = await fetchBatchedRead(figureAddress(table, view, query), signal)
  // A KPI on a public page read by a signed-out visitor keeps its label with a
  // neutral figure rather than an error region.
  if (res.status === 401 || res.status === 403) return undefined
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Failed to aggregate records: ${String(res.status)} ${body}`, {
      cause: { status: res.status, retryAfter: res.headers.get('retry-after') },
    })
  }
  return (await res.json()) as AggregateAnswer
}

/** The figure the server drew for this reader, and when it read it. */
export interface DrawnKpiFigure {
  readonly metric?: number | null
  readonly at?: number | undefined
}

/**
 * The figure the server drew, as the aggregate read's answer and the moment it
 * was read: the query's first read, so it is not asked again while fresh. A
 * ratio's two counts were not drawn, and a figure with no time is not seeded.
 */
const drawnSeed = (aggregate: KpiAggregateConfig, drawn: DrawnKpiFigure | undefined) =>
  drawn?.at === undefined || drawn.metric === undefined || aggregate.function === 'ratio'
    ? {}
    : {
        initialData: { aggregations: { [aggregate.function]: drawn.metric } } as AggregateAnswer,
        initialDataUpdatedAt: drawn.at,
      }

/**
 * A KPI's figure from ONE aggregate read (`GET /api/tables/:t/aggregate`),
 * computed by the database over every matching record — never a page of rows
 * reduced in the browser, which was one full records read per card and wrong
 * past the hundredth record. A figure the server drew is its first read.
 *
 * The query key names the question (table, filter, figure), not the card, so
 * two cards asking the same thing share one request through the page's one
 * query client. Pass no data source to leave it idle.
 */
export function useKpiAggregate(
  dataSource: KpiRecordsDataSource | undefined,
  aggregate: KpiAggregateConfig,
  drawn?: DrawnKpiFigure
) {
  const shared = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  const { filterParam, extraParams } = shared
  const figure = aggregateParam(aggregate)
  const query = {
    ...extraParams,
    ...(filterParam === undefined ? {} : { filter: filterParam }),
    ...(figure === undefined ? {} : { aggregate: figure }),
    ...ratioQuery(aggregate),
  }
  const table = dataSource?.table
  const view = dataSource?.view

  return usePlannedQuery({
    queryKey: ['table-aggregate', table, view, query],
    meta: figureReads(dataSource),
    enabled: table !== undefined && shared.ready,
    retry: retryFaultsOnly,
    queryFn: ({ signal }) =>
      table === undefined
        ? Promise.resolve(undefined)
        : fetchAggregations(table, view, query, signal),
    select: (answer: AggregateAnswer | undefined) => figureOf(answer, aggregate),
    // The page's data block first (the plan answered this figure); else the
    // figure the server drew, when it drew one.
    ...seededQueryOptions(
      shared.ready ? seedAddress(table, view, query) : undefined,
      (body: unknown) => body as AggregateAnswer
    ),
    ...drawnSeed(aggregate, drawn),
  })
}

/**
 * Whether the tile is still loading — not while the figure the server drew
 * stands in for its first read, which it then shows.
 */
const whileFirstRead = (
  loading: boolean,
  drawn: number | null | undefined
): { readonly isLoading: boolean; readonly metric?: number | null } =>
  loading && drawn !== undefined ? { isLoading: false, metric: drawn } : { isLoading: loading }

/**
 * What a table-bound KPI card draws: its figure (from the aggregate read when
 * the server resolved it can answer, else reduced from a page of records) and
 * the records a sparkline reads. Both reads are made only when needed.
 */
export function useKpiTileFigure(
  source: KpiRecordsDataSource,
  options: {
    readonly aggregate: KpiAggregateConfig
    readonly aggregateRead: boolean
    readonly sparkline: boolean
    /** The figure the server drew: its first read while fresh, else shown while that is out. */
    readonly drawn?: number | null
    readonly drawnAt?: number
  }
) {
  // `aggregateRead` is the server's (`resolveKpiAggregateRead`).
  const { aggregate, aggregateRead, drawn } = options
  const readsRecords = !aggregateRead || options.sparkline
  const seed = { metric: drawn, at: options.drawnAt }
  const figure = useKpiAggregate(aggregateRead ? source : undefined, aggregate, seed)
  const listed = useKpiRecords(readsRecords ? source : undefined)
  const rows = listed.data?.records ?? []
  const refetchFigure = figure.refetch
  const refetchRecords = listed.refetch
  // A retry, and a live re-read, ask again only what was read on load: the
  // figure, and the records only when the tile reduces them or draws a sparkline.
  const retry = useCallback(() => {
    if (aggregateRead) void refetchFigure()
    if (readsRecords) void refetchRecords()
  }, [aggregateRead, readsRecords, refetchFigure, refetchRecords])
  useLiveRefresh(source, retry)
  const error = figure.error ?? listed.error
  const tile = {
    rows,
    ...(aggregateRead ? (figure.data ?? { metric: 0 }) : { metric: aggregateKpi(rows, aggregate) }),
    ...whileFirstRead(figure.isLoading || listed.isLoading, options.drawn),
    error,
    isError: error !== null,
    retry,
  }
  useKpiReadState(source.bindTo, tile)
  return tile
}

/**
 * What the tile last read, for the buttons that follow it (`hiddenWhenRead`):
 * a figure that is absent or zero reads `empty`.
 */
function useKpiReadState(
  channel: string | undefined,
  tile: { readonly isLoading: boolean; readonly isError: boolean; readonly metric: number | null }
): void {
  useReadState(
    channel,
    settledReadState(tile.isError, tile.isLoading ? undefined : tile.metric ? 1 : 0)
  )
}
