/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { subscribe as subscribeIslandEvent } from '../runtime/event-bus'
import { IslandHostIdContext } from '../runtime/island-host-context'
import type { RealtimeConnectionStatus } from '@/domain/models/api/realtime/realtime'

/** Logical connectivity state of the page's app connection (APP-REALTIME-055). */
export type RealtimeConnectionState = RealtimeConnectionStatus['status']

/** The root element's mark the page's app connection keeps (`render/scripts/app-connection-script.ts`). */
const PAGE_CONNECTION_ATTRIBUTE = 'data-page-connection'

const isConnectionState = (value: unknown): value is RealtimeConnectionState =>
  value === 'connected' || value === 'reconnecting' || value === 'disconnected'

/** The page's app connection's state as its root element says it, `undefined` on a page without one. */
const pageConnectionNow = (): RealtimeConnectionState | undefined => {
  if (typeof document === 'undefined') return undefined
  const state = document.documentElement.getAttribute(PAGE_CONNECTION_ATTRIBUTE)
  return isConnectionState(state) ? state : undefined
}

/**
 * The state of the page's one app connection, which a signed-in reader's page
 * holds and which carries other people's changes to the tables it reads:
 * `connected` once open, `reconnecting` while it is opening again after a drop,
 * `disconnected` once it gave up. `undefined` on a page that holds none (a
 * visitor's).
 */
export function usePageConnectionStatus(): RealtimeConnectionState | undefined {
  const [status, setStatus] = useState(pageConnectionNow)
  useEffect(() => {
    setStatus(pageConnectionNow())
    return subscribeIslandEvent('sovrium:page-connection', () => setStatus(pageConnectionNow()))
  }, [])
  return status
}

/**
 * The re-read interval of a `system` read: its `pollIntervalMs`, or none. An
 * endpoint has no change feed, so declaring the interval is what makes it poll.
 */
export const resolveRefetchInterval = (pollIntervalMs: number | undefined): number | false =>
  pollIntervalMs ?? false

/**
 * Re-read when a write of the page names this component — by its `props.id`,
 * or by `alias` (a system source's endpoint, which an account form names
 * instead of an id). Neither given, nothing is heard.
 */
export function useRefetchChannel(
  id: string | undefined,
  alias: string | undefined,
  onRefresh: () => void
): void {
  useEffect(() => {
    if (!id && !alias) return undefined
    return subscribeIslandEvent('sovrium:refetch', (detail) => {
      if (detail.id === id || detail.id === alias) onRefresh()
    })
  }, [id, alias, onRefresh])
}

/** The binding keys live refresh reads off a data source. */
export interface LiveRefreshSource {
  readonly table?: string
  readonly view?: string
  /** A system read polls on its interval: an endpoint has no change feed. */
  readonly system?: { readonly pollIntervalMs?: number }
}

/**
 * The interval a binding re-reads on — the ONE rule every bound component
 * follows, the grid included: a `system` read's `pollIntervalMs`, and nothing
 * for a binding to a table, which follows its table over the page's app
 * connection (`runtime/apply-write-remote.ts`).
 */
export function liveRefreshOf(source: LiveRefreshSource | undefined): number | undefined {
  return source?.system?.pollIntervalMs
}

/**
 * Keep a list, a board, a KPI or a chart current where nothing else does: a
 * `system` read calls `reread` every `pollIntervalMs` (a hidden tab skips its
 * polls), and a bound component re-reads when a write of the page names it by
 * the `props.id` on its island host. A binding to a table follows the table
 * over the page's app connection, and is refreshed after every write of the
 * page, so it needs no timer.
 *
 * `poll`, when given, is what the interval calls instead of `reread`: a reader
 * sharing one cached answer with its siblings skips a tick the group already
 * read, while a named refresh still always re-reads.
 */
export function useLiveRefresh(
  source: LiveRefreshSource | undefined,
  reread: () => unknown,
  poll: () => unknown = reread
): void {
  const rereadRef = useRef(reread)
  rereadRef.current = reread
  const pollRef = useRef(poll)
  pollRef.current = poll
  const hostId = useContext(IslandHostIdContext)
  const named = useCallback(() => void rereadRef.current(), [])
  useRefetchChannel(source === undefined ? undefined : hostId, undefined, named)
  const every = resolveRefetchInterval(liveRefreshOf(source))
  useEffect(() => {
    if (every === false) return undefined
    const timer = setInterval(() => {
      if (!document.hidden) void pollRef.current()
    }, every)
    return () => clearInterval(timer)
  }, [every])
}
