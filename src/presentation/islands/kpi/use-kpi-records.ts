/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  createRecordsClient,
  createViewRecordsClient,
} from '@/presentation/islands/runtime/rpc-client'
import { useLazySharedFilter } from '../hooks/use-lazy-shared-filter'
import { figureReads, usePlannedQuery } from '../runtime/planned-query'
import { retryFaultsOnly } from '../runtime/read-failure'
import type { LiveRefreshSource } from '../hooks/use-realtime-subscription'
import type { SharedFilterBindingConfig } from '../hooks/use-shared-filter'
import type { TableRecord } from '../runtime/types'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

const apiClient = createRecordsClient(typeof window !== 'undefined' ? window.location.origin : '')
const viewsClient = createViewRecordsClient(
  typeof window !== 'undefined' ? window.location.origin : ''
)

const DOMAIN_TO_API_OPERATOR: Record<string, string> = {
  eq: 'equals',
  neq: 'notEquals',
  gt: 'greaterThan',
  lt: 'lessThan',
  gte: 'greaterThanOrEqual',
  lte: 'lessThanOrEqual',
  contains: 'contains',
}

export function buildFilterParam(filters: readonly DataFilter[] | undefined): string | undefined {
  if (!filters || filters.length === 0) return undefined
  const conditions = filters.map((f) => ({
    field: f.field,
    operator: DOMAIN_TO_API_OPERATOR[f.operator] ?? f.operator,
    value: f.value,
  }))
  return JSON.stringify({ and: conditions })
}

/** One page of records — through the bound view's route when there is one, so the view's filter applies. */
const requestRecords = (
  table: string,
  view: string | undefined,
  query: Readonly<Record<string, string>>,
  signal: AbortSignal
) =>
  view === undefined
    ? apiClient.api.tables[':tableId'].records.$get(
        { param: { tableId: table }, query },
        { init: { signal } }
      )
    : viewsClient.api.tables[':tableId'].views[':viewId'].records.$get(
        { param: { tableId: table, viewId: view }, query },
        { init: { signal } }
      )

export interface KpiRecordsDataSource extends SharedFilterBindingConfig, LiveRefreshSource {
  readonly table: string
  /** The other tables its figure reads values of, stamped by the server (`page-data-reads.ts`). */
  readonly reads?: readonly string[]
  readonly view?: string
  readonly filter?: readonly DataFilter[]
}

export interface KpiFetchResult {
  readonly records: readonly TableRecord[]
}

/**
 * Fetches records for the KPI component in a single page (limit 100).
 *
 * Mirrors `useChartRecords` — KPI aggregation runs client-side over the
 * default records-API page envelope.
 */
export function useKpiRecords(dataSource: KpiRecordsDataSource | undefined) {
  // A binding on a filter bar narrows the read to what the bar holds.
  const shared = useLazySharedFilter(
    { bindTo: dataSource?.bindTo, sharedFilter: dataSource?.sharedFilter },
    buildFilterParam(dataSource?.filter)
  )
  const { filterParam, extraParams } = shared

  const queryKey = ['kpi-records', dataSource?.table, dataSource?.view, filterParam, extraParams]

  return usePlannedQuery({
    queryKey,
    meta: figureReads(dataSource),
    enabled: Boolean(dataSource?.table) && shared.ready,
    retry: retryFaultsOnly,
    queryFn: async ({ signal }): Promise<KpiFetchResult> => {
      if (!dataSource?.table) return { records: [] }

      const query = {
        ...extraParams,
        page: '1',
        limit: '100',
        ...(filterParam && { filter: filterParam }),
      }

      const res = await requestRecords(dataSource.table, dataSource.view, query, signal)

      // GAP-I1: a KPI on a PUBLIC page may be loaded by an anonymous visitor on
      // an app where `app.auth` IS configured. Record reads require a session,
      // so the fetch 401s (or 403s) for anonymous visitors. Rather than surface
      // a raw error region that replaces the whole card (and drops the label),
      // degrade gracefully: treat an auth-gated denial as "no records", so the
      // island still renders its server-known label with a neutral value.
      if (res.status === 401 || res.status === 403) {
        return { records: [] }
      }

      if (!res.ok) {
        const body = await res.text()
        throw new Error(`Failed to fetch records: ${String(res.status)} ${body}`, {
          cause: { status: res.status },
        })
      }

      const json = (await res.json()) as {
        records?: readonly (TableRecord & { fields?: TableRecord })[]
      }

      const rawRecords = json.records ?? []
      const flatRecords: readonly TableRecord[] = rawRecords.map((r) => {
        const { fields, ...rest } = r
        return { ...rest, ...(fields ?? {}) }
      })

      return { records: flatRecords }
    },
  })
}
