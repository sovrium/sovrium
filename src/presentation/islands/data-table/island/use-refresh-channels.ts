/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useRefetchChannel } from '../../hooks/use-realtime-subscription'

interface RefreshChannelsParams {
  /** Component id (`props.id`) a sibling action names when it asks for a re-read. */
  readonly sourceId: string | undefined
  /**
   * A system source's endpoint, which a sibling may name instead of an id: an
   * account form that just changed the reader's keys, passkeys or sessions asks
   * every grid reading that list to re-read, whatever its id.
   */
  readonly endpoint?: string | undefined
  readonly onRefresh: () => void
}

/**
 * The out-of-band channel that asks this grid to re-read: an engine write
 * whose answer says nothing of what it changed (`sovrium:refetch`), which
 * names this grid by its COMPONENT id or its endpoint, so it composes with a system-source binding too, where
 * there is no table to name.
 *
 * A write made elsewhere on the page — a quick-edit drawer's
 * `sovrium:crud-success` included, which is an alias of it — reaches the grid
 * through the page's write entry point (`runtime/apply-write.ts`), from what
 * its query declared it reads, so the grid does not listen for it here.
 */
export function useGridRefreshChannels({
  sourceId,
  endpoint,
  onRefresh,
}: RefreshChannelsParams): void {
  useRefetchChannel(sourceId, endpoint, onRefresh)
}
