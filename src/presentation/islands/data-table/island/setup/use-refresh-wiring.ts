/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { settledReadState } from '@/domain/models/app/pages/read-state-gate-service'
import { useReadState } from '../../../hooks/use-read-state'
import { usePageConnectionStatus } from '../../../hooks/use-realtime-subscription'
import { useGridRefresh, useSortRefusal } from '../../../hooks/use-sort-refusal'
import { busySeconds } from '../../../runtime/retry-after'
import { useGridRefreshChannels } from '../use-refresh-channels'
import type { SetupContext } from './setup-params'
import type { EffectiveLayout } from './use-effective-layout'
import type { RecordsQuery } from './use-records-query'

export type RefreshWiring = ReturnType<typeof useRefreshWiring>

/**
 * Everything that decides when the grid re-reads, and what happens when a read
 * is refused.
 *
 * A sort is adopted optimistically: the header click writes state, and that
 * state feeds the request. That makes the adoption REVERSIBLE — a read that
 * fails puts the previous sort back, so the last good page returns from cache
 * and `aria-sort` stops claiming an ordering the server refused.
 */
export function useRefreshWiring(
  ctx: SetupContext,
  layout: EffectiveLayout,
  records: RecordsQuery
) {
  const { queryKey } = records.query

  const sortRefusal = useSortRefusal(records.query.isError, records.query.error, layout.tableState)

  const handleRefresh = useGridRefresh(ctx.queryClient, queryKey, sortRefusal.clearReadError)
  // A busy instance's Retry asks the refused sort again; any other Retry re-reads.
  const retryRead = (): void => {
    if (!sortRefusal.askRefusedSortAgain()) handleRefresh()
  }
  // The instance answered the read busy: the rows stay, its wait runs, the grid says so.
  const paused =
    busySeconds(records.query.failureReason) > 0 || busySeconds(sortRefusal.readError) > 0

  // An engine write naming the grid (`sovrium:refetch`, by component id or
  // endpoint). Any other write of the page, and another person's change to the
  // table, reach the grid through `runtime/apply-write.ts`.
  useGridRefreshChannels({
    sourceId: ctx.params.searchSourceId,
    endpoint: ctx.params.dataSource.system?.endpoint,
    onRefresh: handleRefresh,
  })

  // What the latest read answered, for the buttons that follow this grid by
  // its id or its channel (`hiddenWhenRead` / `disabledWhenRead`).
  const { dataSource } = ctx.params
  useReadState(
    dataSource.bindTo ?? dataSource.system?.bindTo,
    settledReadState(records.query.isError, records.query.data?.records.length),
    ctx.params.searchSourceId
  )

  // The page's app connection carries other people's changes to the table:
  // its state is the grid's, so a reader sees when the grid stopped following.
  // A system source follows no table.
  const pageConnection = usePageConnectionStatus()
  const connectionStatus = ctx.isSystemSource ? undefined : pageConnection

  return { sortRefusal, handleRefresh, retryRead, paused, connectionStatus, queryKey }
}
