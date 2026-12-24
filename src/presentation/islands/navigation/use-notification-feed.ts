/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect } from 'react'
import { READ_ONCE_QUERY_OPTIONS } from '../runtime/query-client'

/** One notification as the bell draws it — the fields `GET /api/notifications` answers. */
export interface BellNotification {
  readonly id: string
  readonly title: string
  readonly read: boolean
  readonly source: { readonly table: string; readonly recordId: string } | null
}

/** Her notifications and unread count, as the store last answered them. */
interface Feed {
  readonly notifications: readonly BellNotification[]
  readonly unreadCount: number
}

/** What the bell draws before the first read answers. */
const EMPTY_FEED: Feed = { notifications: [], unreadCount: 0 }

/** How long a dropped connection first waits before it opens again; each retry waits longer. */
const RECONNECT_DELAY_MS = 3000

/** Reconnections in a row before the bell stops following; an open connection resets the count. */
const MAX_RECONNECTS = 5

/** Read her notifications; a failed read keeps what the bell last drew. */
async function readFeed(limit: number, signal: AbortSignal): Promise<Feed | undefined> {
  try {
    const response = await fetch('/api/notifications', { credentials: 'include', signal })
    if (!response.ok) return undefined
    const body = (await response.json()) as Feed
    return { notifications: body.notifications.slice(0, limit), unreadCount: body.unreadCount }
  } catch {
    return undefined
  }
}

/** Whether a frame says her notifications changed. */
const isNotificationsChange = (data: unknown): boolean => {
  if (typeof data !== 'string') return false
  try {
    return (JSON.parse(data) as { readonly type?: unknown }).type === 'notifications-changed'
  } catch {
    return false
  }
}

/**
 * Say that the server closed the connection because the session ended (`4401`)
 * or the reader's access changed (`4001`): a `sovrium:reader-changed` event and
 * a `data-reader-changed` mark on the root element, which in-page navigation
 * reads to forget every page it kept for her (`spa-nav-account.ts`). Written
 * out in each socket rather than shared: a module shared by two islands would
 * be one more chunk to load for each.
 */
function announceReaderChange(code: number): void {
  if (code !== 4401 && code !== 4001) return
  document.documentElement.setAttribute('data-reader-changed', '')
  document.dispatchEvent(new CustomEvent('sovrium:reader-changed', { detail: { code } }))
}

/** Re-read on every `notifications-changed` frame of her app connection, reconnecting a few times. */
function useFollow(reread: () => void): void {
  useEffect(() => {
    const state: {
      socket?: WebSocket
      retry?: ReturnType<typeof setTimeout>
      ended: boolean
      attempts: number
    } = { ended: false, attempts: 0 }
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const open = (): void => {
      const socket = new WebSocket(`${scheme}://${window.location.host}/api/realtime/connection`)
      socket.onopen = () => {
        state.attempts = 0
      }
      socket.onmessage = (event) => {
        if (isNotificationsChange(event.data)) reread()
      }
      socket.onclose = (event) => {
        announceReaderChange(event.code)
        // 1008 is a refusal (the session ended): opening again would be refused too.
        if (state.ended || event.code === 1008 || state.attempts >= MAX_RECONNECTS) return
        state.attempts += 1
        state.retry = setTimeout(open, RECONNECT_DELAY_MS * state.attempts)
      }
      state.socket = socket
    }
    open()
    return () => {
      state.ended = true
      if (state.retry !== undefined) clearTimeout(state.retry)
      state.socket?.close()
    }
  }, [reread])
}

/**
 * The signed-in reader's notifications, followed live: read once on mount,
 * and again on each change her app connection announces. The bell RE-READS
 * rather than trusting a pushed payload, so what it draws is always what the
 * store answers her. Marking one read, or all, re-reads too.
 */
export function useNotificationFeed(limit: number) {
  const { data, refetch } = useQuery({
    queryKey: ['notifications', limit],
    // A failed read keeps what the bell last drew: an undefined answer throws,
    // and a query in error keeps its previous data.
    queryFn: async ({ signal }) => {
      const next = await readFeed(limit, signal)
      if (next === undefined) throw new Error('notifications')
      return next
    },
    ...READ_ONCE_QUERY_OPTIONS,
  })
  const reread = useCallback(() => void refetch(), [refetch])
  useFollow(reread)
  const feed = data ?? EMPTY_FEED

  const markRead = useCallback(
    (id: string): Promise<unknown> =>
      fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
        method: 'POST',
        credentials: 'include',
      }).catch(() => undefined),
    []
  )
  const markAllRead = useCallback(() => {
    void fetch('/api/notifications/read-all', { method: 'POST', credentials: 'include' })
      .catch(() => undefined)
      .then(reread)
  }, [reread])

  return { ...feed, markRead, markAllRead }
}
