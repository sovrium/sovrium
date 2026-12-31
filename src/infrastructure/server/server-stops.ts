/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { createStopEffect } from '@/infrastructure/server/bun-listener'
import type { DesktopSessionsRelease } from '@/infrastructure/computer/computer-desktop-sessions'
import type { DomainRuntime } from '@/infrastructure/server/domain-runtime'
import type { StopOptions } from '@/infrastructure/server/stop-options'

/**
 * A bound server's two stops. `stop` ends the desktop app's sessions first;
 * `stopHandingOver` (a `--watch` restart in this process) keeps them for the
 * server booted next, handed over once no request of this one is left. Both
 * run `afterStop` once the listener is closed.
 */
export const createServerStops = (
  server: ReturnType<typeof Bun.serve>,
  runtime: DomainRuntime,
  options: Omit<StopOptions, 'endDesktopSessions'> & {
    readonly desktopSessions: DesktopSessionsRelease
    readonly afterStop: Effect.Effect<unknown>
  }
) => {
  const { desktopSessions, afterStop, ...stopOptions } = options
  const stopping = (endDesktopSessions: Effect.Effect<void>, last: Effect.Effect<void>) =>
    createStopEffect(server, runtime, { ...stopOptions, endDesktopSessions }).pipe(
      Effect.ensuring(afterStop),
      Effect.ensuring(last)
    )
  return {
    stop: stopping(desktopSessions.end, Effect.void),
    stopHandingOver: stopping(Effect.void, desktopSessions.handOver),
  }
}
