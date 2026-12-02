/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useDataTableState } from '../../../hooks/use-data-table-state'
import { keptSorting } from '../kept-arrangement'
import { cappedPageSize } from './row-cap'
import type { SetupContext } from './setup-params'

export type EffectiveLayout = ReturnType<typeof useEffectiveLayout>

/**
 * The table state the grid draws from: its page size and its row height as the
 * author declared them — the page never larger than the binding's `limit` —
 * unless a signed-in reader keeps her own page size, sort and column widths
 * (`viewState`, stamped by the server), which the grid then starts from.
 */
export function useEffectiveLayout(ctx: SetupContext) {
  const authorPageSize = cappedPageSize(
    ctx.params.dataSource.limit,
    ctx.params.paginationConfig?.pageSize
  )
  const kept = ctx.params.viewState?.state
  const tableState = useDataTableState({
    initialPageSize: kept?.pageSize ?? authorPageSize,
    initialRowHeight: ctx.params.initialRowHeight,
    initialSorting: keptSorting(kept),
    initialColumnSizing: { ...kept?.columnSizing },
  })

  return { tableState, authorPageSize }
}
