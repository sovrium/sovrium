/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { buildSystemQueryString, parseSystemEnvelope } from '../hooks/use-system-source-fetch'
import { readModelPageAddress, readModelPageOf, readsReadModel } from './read-model-table-fetch'
import type { DataTableFetchResult, ResolvedQuery } from './data-table-fetch'

/** The read a grid over a system endpoint or a read model sends for the page it shows. */
interface SystemPageRead {
  /** The GET's address: the key the page's data block may answer it under. */
  readonly address: string | undefined
  /** That GET's body, as the grid keeps it. */
  readonly read: (body: unknown) => DataTableFetchResult
  /** Whether it goes out in the page's batch of reads (a read model's). */
  readonly batched: boolean
}

/**
 * The page a grid bound to a system source asks for, so it starts from the
 * page's data block when the server drew that very page: `undefined` for a grid
 * over a table. A grid whose answer is more than one page of the endpoint (a
 * summary reduced from an unwindowed read) names no address, and reads.
 */
export function systemPageRead(q: ResolvedQuery): SystemPageRead | undefined {
  const { system } = q
  if (system === undefined) return undefined
  if (readsReadModel(system)) {
    return {
      address: readModelPageAddress(q, system),
      read: readModelPageOf(q, system),
      batched: true,
    }
  }
  const summed = q.summary !== undefined && q.summary.length > 0
  return {
    address: summed ? undefined : `${system.endpoint}?${buildSystemQueryString({ ...q, system })}`,
    read: (body) =>
      parseSystemEnvelope(system, q.sourceId, (body ?? {}) as Record<string, unknown>),
    batched: false,
  }
}
