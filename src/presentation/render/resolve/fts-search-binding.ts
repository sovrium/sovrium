/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_PAGE_SIZE } from '@/domain/kernel/sql/page-window'
import { toRecordsApiFilterParam } from '@/domain/models/app/pages/data-filter-api-service'
import type { DataSource } from '@/domain/models/app/pages/components/data-source'

/**
 * Where a `mode: search` binding searches, decided from the rows the page read.
 *
 * The page reads the binding's rows up to one records page ({@link MAX_PAGE_SIZE})
 * plus one, the row that says whether more exist:
 *
 * - they all fit: the page ships them all and the browser filters them;
 * - more exist: the page ships the first `limit` rows (at most one records page)
 *   and the search island asks the records endpoint (`?q=`) for each query,
 *   within the binding's own `filter` — the word search over the table's
 *   `fullTextSearch` fields, or the substring search where it declares none.
 *
 * Nothing the author declares chooses between the two: a table that grows past
 * one page moves to the database at its next page load.
 */

type Row = Readonly<Record<string, unknown>>

/** The SSR read of a search binding: one records page, and one row to tell whether more exist. */
export const SEARCH_READ_WINDOW = { pageSize: MAX_PAGE_SIZE + 1 } as const

/** The rows a database-searched binding shows at a time — its `limit`, within the endpoint's page cap. */
const pageSizeOf = (dataSource: DataSource | undefined): number =>
  Math.min(dataSource?.limit ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE)

/**
 * The rows the page ships and the island prop telling the search list where to
 * ask: none when every row fits on the page, `_searchServer` otherwise.
 */
export function searchWindowOf(
  dataSource: DataSource | undefined,
  rows: readonly Row[]
): { readonly rows: readonly Row[]; readonly props: { readonly _searchServer?: string } } {
  if (rows.length <= MAX_PAGE_SIZE || typeof dataSource?.table !== 'string') {
    return { rows, props: {} }
  }
  const limit = pageSizeOf(dataSource)
  const filter = toRecordsApiFilterParam(dataSource.filter)
  return {
    rows: rows.slice(0, limit),
    props: {
      _searchServer: JSON.stringify({
        table: dataSource.table,
        limit,
        ...(filter !== undefined ? { filter } : {}),
      }),
    },
  }
}
