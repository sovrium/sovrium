/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'

/** One open app connection, counted for its person in the hub it opened on. */
export interface PersonConnection {
  /** Whether it is her first open connection. */
  readonly first: boolean
  /**
   * Count it out; `true` when it was her last. Acts on the hub it was counted
   * in, even once that server has stopped, and counts out once.
   */
  readonly disconnect: () => boolean
}

/**
 * Who has an app connection open on the running server: the presence the user
 * directory shows and filters on. Without a running hub, nobody is online.
 */
export class OnlinePeople extends Context.Service<
  OnlinePeople,
  {
    /** Whether one of the person's app connections is open. */
    readonly isOnline: (appId: string, userId: string) => boolean
    /** The ids of the app's people with an open app connection, in no particular order. */
    readonly onlineOf: (appId: string) => readonly string[]
    /**
     * Count one more open app connection for a person. With no server running
     * nothing is counted, and it is never her first.
     */
    readonly connect: (appId: string, userId: string) => PersonConnection
  }
>()('OnlinePeople') {}
