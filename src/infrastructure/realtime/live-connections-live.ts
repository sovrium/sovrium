/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { LiveConnections } from '@/application/ports/services/live-connections'
import { closeUserConnections, registerConnection } from './connection-counter'

/**
 * {@link LiveConnections} over the running server's realtime hub (none:
 * nothing closes, and every registration is refused).
 */
export const LiveConnectionsLive = Layer.succeed(
  LiveConnections,
  LiveConnections.of({
    closeForGrantChange: (userId) => closeUserConnections(userId),
    register: registerConnection,
  })
)
