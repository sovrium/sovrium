/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { LiveConnections } from '@/application/ports/services/live-connections'

/**
 * Close every live connection of a person whose grant just changed (a role,
 * an attribute a row rule reads): her client reconnects and is granted again
 * against the new answer. Answers how many were closed.
 */
export const closeLiveConnectionsOnGrantChange = (
  userId: string
): Effect.Effect<number, never, LiveConnections> =>
  Effect.service(LiveConnections).pipe(
    Effect.map((connections) => connections.closeForGrantChange(userId)),
    Effect.withSpan('auth.close-live-connections-on-grant-change')
  )
