/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer } from 'effect'
import { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import { ServerState } from '@/infrastructure/server/server-state'

/**
 * The live `RefinementPacing`: the pacing the server holds in its own state
 * (`ServerState`), so every runtime of one server paces against the same
 * permits and windows, and two servers in one process never share them.
 */
export const RefinementPacingLive = Layer.effect(
  RefinementPacing,
  Effect.map(ServerState, ({ refinementPacing }) => refinementPacing)
)
