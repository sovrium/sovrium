/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The WebSocket transport of a table subscription: the upgrade, the events it
 * sends, and the per-connection state that re-checks the read grant.
 */

import { upgradeWebSocket } from '@hono/bun'
import { REALTIME_TRANSPORT_CONFIG } from '@/domain/models/api/realtime/realtime'
import {
  scopeChangeToReader,
  type RowReadRule,
} from '@/domain/models/app/tables/realtime-row-scope-service'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { closesOnTooBig } from './client-frame'
import { orderedDelivery } from './ordered-delivery'
import {
  readableChange,
  toWebSocketWireMessage,
  withOwnMutationId,
  withStringRelationshipLinks,
  type RowStreamColumns,
} from './subscription-payload'
import type { ConnectionHooks } from '@/application/ports/services/live-connections'
import type { RequestRealtime } from '@/presentation/api/runtime/request-realtime'
import type { Context } from 'hono'

// ---------------------------------------------------------------------------
// WebSocket transport
// ---------------------------------------------------------------------------

/**
 * Detect a WebSocket upgrade handshake. A browser `WebSocket` client sends
 * `Upgrade: websocket`; a plain `fetch`/SSE caller does not.
 */
export const isWebSocketUpgrade = (c: Context): boolean =>
  (c.req.header('upgrade') ?? '').toLowerCase() === 'websocket'

/** The minimal `send`/`close` surface of a Hono WebSocket context. */
interface SendableWebSocket {
  readonly send: (data: string) => unknown
  readonly close: (code?: number, reason?: string) => void
}

/** Per-connection teardown handle held across the WebSocket lifetime. */
interface WebSocketConnectionState {
  unsubscribe?: () => void
  heartbeat?: ReturnType<typeof setInterval>
}

/**
 * Serialise and send a realtime message over a WebSocket. A send on an
 * already-closed socket is swallowed — `onClose` runs the teardown path.
 */
const sendWebSocketMessage = (ws: SendableWebSocket, msg: Record<string, unknown>): void => {
  try {
    ws.send(JSON.stringify(msg))
  } catch {
    // Connection already torn down.
  }
}

/**
 * How one change is sent (`ordered-delivery.ts`): at once, or after the
 * account's standing in the order the changes came. A send that throws, a
 * standing that cannot be read, an account that no longer stands, or too
 * many changes waiting closes this socket with the grant-changed code, and
 * nothing more is sent to it; no other socket is held back.
 */
const deliveryOf = (
  ws: SendableWebSocket,
  unsubscribe: () => void,
  standing: (() => Promise<boolean>) | undefined
) =>
  orderedDelivery<Record<string, unknown>>({
    send: (message) => {
      ws.send(JSON.stringify(message))
    },
    close: () => {
      unsubscribe()
      ws.close(REALTIME_TRANSPORT_CONFIG.grantChangedCloseCode, 'grant-changed')
    },
    standing,
  })

/** What one WebSocket's events are built from. */
interface WebSocketEventsParams {
  /** The channels the socket listens on. */
  readonly channels: RequestRealtime['channels']
  readonly appId: string
  readonly tableName: string
  readonly columns: RowStreamColumns
  readonly fields: readonly string[] | undefined
  readonly reads: RowReadRule | undefined
  readonly links: readonly string[]
  /** Released on `onClose` so the per-user connection counter does not leak. */
  readonly release: () => void
  /** Hands the registry how this socket is closed and re-checked. */
  readonly bind: (hooks: ConnectionHooks) => void
  /** The session the socket was opened with: its own writes' events carry their mutation id. */
  readonly sessionId: string
  /** Resolves the grant again and answers whether it still matches. */
  readonly recheck: NonNullable<ConnectionHooks['recheck']>
  /** Whether the account still stands, judged at each change; absent when nothing is judged. */
  readonly standing?: (() => Promise<boolean>) | undefined
  /** Closes the socket on a message past what one may be, and says so. */
  readonly closesOnTooBig: ReturnType<typeof closesOnTooBig>
}

/**
 * Build the per-connection event callbacks for one upgraded WebSocket.
 *
 * The socket is registered as a channel-manager listener (the SAME fan-out
 * the SSE transport uses) so it receives live `insert`/`update`/`delete`
 * change events. A `subscribed` confirmation is sent on open, a 30s heartbeat
 * ping keeps the connection alive, a client `ping` is answered with a `pong`,
 * and the channel listener + heartbeat timer are torn down on close.
 */
const buildWebSocketEvents = (params: WebSocketEventsParams) => {
  const { appId, tableName, columns, fields, reads, links, release, bind, recheck } = params
  const state: WebSocketConnectionState = {}
  return {
    onOpen(_event: Event, ws: SendableWebSocket): void {
      sendWebSocketMessage(ws, { type: 'subscribed', table: tableName })
      const deliver = deliveryOf(ws, () => state.unsubscribe?.(), params.standing)

      const channel = { kind: 'table', appId, table: tableName } as const
      state.unsubscribe = params.channels.listen(channel, (event) => {
        const scoped = scopeChangeToReader(event, reads)
        if (scoped === undefined) return
        const wire = toWebSocketWireMessage(readableChange(columns, scoped), fields)
        deliver(
          withOwnMutationId(withStringRelationshipLinks(wire, links), event, params.sessionId)
        )
      })

      state.heartbeat = setInterval(() => {
        sendWebSocketMessage(ws, { type: 'heartbeat', timestamp: new Date().toISOString() })
      }, REALTIME_TRANSPORT_CONFIG.heartbeatIntervalMs)

      // A grant change or the end of the socket's session — at once from an
      // in-process door, or at the next re-check for one made elsewhere —
      // closes the socket with the code the registry hands over (grant-changed:
      // reconnect; session-ended: sign in again). The listener goes first so
      // nothing more is sent; `onClose` still runs the rest of the teardown.
      bind({
        close: (cause) => {
          if (state.unsubscribe) state.unsubscribe()
          try {
            ws.close(cause.code, cause.reason)
          } catch {
            // Already closing — `onClose` runs the teardown path.
          }
        },
        recheck,
      })
    },
    onMessage(event: { data: unknown }, ws: SendableWebSocket): void {
      if (params.closesOnTooBig(event.data, ws)) return
      // A client-sent `ping` keep-alive is answered with a `pong`.
      const text = typeof event.data === 'string' ? event.data : ''
      if (text.includes('ping')) {
        sendWebSocketMessage(ws, { type: 'pong', timestamp: new Date().toISOString() })
      }
    },
    onClose(): void {
      if (state.unsubscribe) state.unsubscribe()
      if (state.heartbeat) clearInterval(state.heartbeat)
      release()
    },
  }
}

/**
 * Upgrade the request to a WebSocket connection driven by the per-connection
 * event callbacks built by {@link buildWebSocketEvents}.
 */
export const handleWebSocketUpgrade = (params: {
  readonly c: Context
  readonly channels: RequestRealtime['channels']
  readonly appId: string
  readonly tableName: string
  readonly columns: RowStreamColumns
  readonly fields: readonly string[] | undefined
  readonly reads: RowReadRule | undefined
  readonly links: readonly string[]
  /** The session the socket was opened with: its own writes' events carry their mutation id. */
  readonly sessionId: string
  readonly release: () => void
  readonly bind: (hooks: ConnectionHooks) => void
  readonly recheck: NonNullable<ConnectionHooks['recheck']>
  readonly standing?: (() => Promise<boolean>) | undefined
}): Promise<Response> => {
  const { c, ...events } = params
  const middleware = upgradeWebSocket(() =>
    buildWebSocketEvents({ ...events, closesOnTooBig: closesOnTooBig(requestEnv(c)) })
  )

  // `upgradeWebSocket` is a Hono middleware: invoke it directly with a no-op
  // `next` so it runs `server.upgrade()` and returns the 101 handshake.
  return Promise.resolve(middleware(c, async () => undefined)).then(
    (res) => res ?? new Response(undefined, { status: 426 })
  )
}
