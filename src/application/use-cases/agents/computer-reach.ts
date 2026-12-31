/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computerAccessRefusal, parseComputerEnv } from '@/domain/models/process-env/computer'
import type { ComputerReach } from '@/domain/models/app/agents/computer-agent-service'

/**
 * Where the computer family can act for this engine under `env`: on or off,
 * and whether the desktop app runs it. A malformed variable reads as off,
 * which the boot check has already refused.
 */
export const computerReachOf = (
  env: Readonly<Record<string, string | undefined>>
): ComputerReach => {
  const parsed = parseComputerEnv(env)
  if (!parsed.ok) return { on: false, desktop: false }
  return {
    on: computerAccessRefusal(parsed.config, 'engine') === undefined,
    desktop: computerAccessRefusal(parsed.config, 'desktop') === undefined,
  }
}
