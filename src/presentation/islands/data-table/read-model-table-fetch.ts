/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { failedReadCause, parseSystemEnvelope } from '../hooks/use-system-source-fetch'
import { systemReadDoor } from '../runtime/batched-read'
import { computeRowAggregations } from './summary-aggregate'
import type { DataTableFetchResult, ResolvedQuery } from './data-table-fetch'
import type { DataTableSystemSource } from '@/domain/models/app/pages/components/component-types/data/table/schema'

/**
 * A grid bound to a read model: one page of the read model's own read
 * (`GET /api/read-models/<name>`), which the server binds the grid to as a
 * system source (`render/resolve/read-model-binding.ts`).
 *
 * A read model pages by `limit` and `offset`, orders by one column of its
 * answer and takes no search term, so its address is built here rather than by
 * the system endpoints' builder: the read its source names, the grid's page
 * size, an offset in rows, the first sort. Its first page is the key the page's data block
 * carries its answer under, so the grid starts from the page and sends
 * nothing; a page the block left out, and every later one, goes out with the
 * page's batch of reads.
 */

/** Whether a system source is a read model's read. */
export const readsReadModel = (system: DataTableSystemSource): boolean =>
  systemReadDoor(system.endpoint) !== undefined

/**
 * The address of the page of a read model a grid's question reads: the read
 * its source names (its `endpoint`, the params already in its query), with the
 * grid's window and order.
 */
export function readModelPageAddress(q: ResolvedQuery, system: DataTableSystemSource): string {
  const { pathname, searchParams: params } = new URL(system.endpoint, 'http://read.invalid')
  const { pageIndex, pageSize } = q.pagination
  params.set('limit', String(pageSize))
  if (pageIndex > 0) params.set('offset', String(pageIndex * pageSize))
  if (q.sortParam) params.set('sort', q.sortParam.split(',')[0] ?? '')
  return `${pathname}?${params.toString()}`
}

/**
 * A read model's answer as the grid keeps it: its rows, its total where the
 * records list says it (`pagination.total`), and its footer's figures, reduced
 * from its rows when they are the whole answer. A page of several carries no
 * figure: one page's sum is never shown as the answer's.
 */
export const readModelPageOf =
  (q: ResolvedQuery, system: DataTableSystemSource) =>
  (body: unknown): DataTableFetchResult => {
    const json = (body ?? {}) as Record<string, unknown>
    const page = parseSystemEnvelope(system, q.sourceId, json)
    const total = (json['pagination'] as { readonly total?: unknown } | undefined)?.total
    return {
      ...page,
      ...(typeof total === 'number' && { total }),
      ...(q.summary &&
        q.summary.length > 0 &&
        typeof total === 'number' &&
        total <= page.records.length && {
          aggregations: computeRowAggregations(page.records, q.summary),
        }),
    }
  }

/** Read one page of a read model, in the page's batch of reads. */
export async function runReadModelFetch(
  q: ResolvedQuery,
  system: DataTableSystemSource,
  signal: AbortSignal
): Promise<DataTableFetchResult> {
  const res = await systemReadDoor(system.endpoint)!(readModelPageAddress(q, system), signal)
  if (!res.ok) {
    throw new Error(`The server refused this request (${res.status}).`, {
      cause: await failedReadCause(res),
    })
  }
  return readModelPageOf(q, system)((await res.json()) as unknown)
}
