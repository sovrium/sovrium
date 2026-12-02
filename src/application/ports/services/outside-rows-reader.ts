/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'

/** What a page asks of a table whose rows live in an outside database. */
export interface OutsideRowsQuery {
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
  /** Rows per page; absent reads the records API's first page. */
  readonly pageSize?: number
  /** 1-based page; `1` when absent. */
  readonly page?: number
  /**
   * The key of the one record a single-record page shows, read by its key
   * whatever the URL segment carrying it is called; the other fields are
   * ignored when it is set.
   */
  readonly recordId?: string
}

/**
 * Read a table whose rows live in an outside database as the caller holding
 * `session` (none: a visitor), through the outside permission compiler the
 * records API answers by: the rows she may read, less the fields she may not,
 * and how many she may read in all. Supplied by the route layer; a read that
 * cannot be made answers no row.
 */
export type ReadOutsideRows = (
  app: App,
  tableName: string,
  session: SessionInfo | undefined,
  query: OutsideRowsQuery
) => Promise<{ readonly rows: readonly Record<string, unknown>[]; readonly total: number }>
