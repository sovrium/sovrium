/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'

/** Why a connection is being closed: the WebSocket close code and reason it carries. */
export interface ConnectionCloseCause {
  readonly code: number
  readonly reason: 'grant-changed' | 'session-ended'
}

/** One re-check sweep, shared by every connection it judges. */
export interface RecheckSweep {
  /**
   * Compute `key` once per sweep: the first caller's promise is handed to every
   * later caller asking for the same key, so a resolution shared by several
   * connections (the same user on the same table) runs once.
   */
  readonly memo: <A>(key: string, compute: () => Promise<A>) => Promise<A>
}

/** What a transport binds to its registration once the connection is open. */
export interface ConnectionHooks {
  /** End the connection for `cause`. The registry calls it at most once. */
  readonly close: (cause: ConnectionCloseCause) => void
  /**
   * Resolve the grant again and answer whether it still matches the one the
   * connection opened with. Omitted by a transport whose lifetime is already
   * shorter than the re-check interval.
   */
  readonly recheck?: (sweep: RecheckSweep) => Promise<boolean>
}

/**
 * The per-user cap a connection counts against: a record subscription, or a
 * presence stream. Each pool holds `maxConnectionsPerUser` connections.
 */
export type ConnectionPool = 'subscription' | 'presence'

/**
 * Result of attempting to register one more connection for a user.
 *
 * `accepted` carries a `release` thunk the caller MUST invoke when the
 * connection terminates (SSE teardown, WebSocket `onClose`) so the registry
 * does not leak, and a `bind` the transport calls once the connection is open
 * to hand over how it is closed and re-checked.
 */
export type ConnectionRegistration =
  | {
      readonly accepted: true
      readonly release: () => void
      readonly bind: (hooks: ConnectionHooks) => void
    }
  | { readonly accepted: false; readonly current: number; readonly limit: number }

/** An accepted registration: its release, and how the open connection binds its hooks. */
export type AcceptedRegistration = Extract<ConnectionRegistration, { readonly accepted: true }>

/**
 * The live connections (record streams, presence, app connections) this
 * server holds open for each person.
 *
 * A change to what a person may read (a role, an attribute a row rule reads)
 * closes every connection she holds, as a grant change: each was granted
 * against the old answer, and her client reconnects under the new one. A
 * connection still in its handshake is left alone, since it resolves the
 * grant as it stands now.
 */
export class LiveConnections extends Context.Service<
  LiveConnections,
  {
    /** Close every live connection of one person, for a grant change; how many closed. */
    readonly closeForGrantChange: (userId: string) => number
    /**
     * Count one more connection of `userId`, opened with the session
     * `sessionId`, against her cap in `pool` (a record subscription by
     * default). Past the cap, or with no server running, it is refused with
     * the count and the cap a 429 names. `release` is idempotent.
     */
    readonly register: (
      userId: string,
      sessionId: string,
      options?: { readonly pool?: ConnectionPool }
    ) => ConnectionRegistration
  }
>()('LiveConnections') {}
