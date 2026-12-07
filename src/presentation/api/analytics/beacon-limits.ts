/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-address budgets of the two public analytics beacons.
 *
 * `POST /api/analytics/collect` and `POST /api/analytics/click` are public, so
 * without a budget of their own one machine could write a row per request up to
 * the API-wide ceiling. Each endpoint counts separately, under the address
 * `getRequestRateLimitKey` reads (it honours `TRUSTED_PROXY_HOPS`).
 *
 * A beacon over its budget is still answered `204`: the handler asks
 * {@link BeaconLimits.admits} and stores nothing when it says no. A refused
 * beacon is not counted, so a flood cannot keep pushing its own window forward.
 *
 * The windows are built once per registration of the analytics routes, so a
 * server booted again in the same process starts with fresh budgets.
 */

import { ANALYTICS_BEACON_RATE_LIMIT } from '@/domain/models/app/analytics/beacon-rate-limit'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import type { Context } from 'hono'

/** The beacon an attempt is counted against. */
export type Beacon = 'collect' | 'click'

export interface BeaconLimits {
  /** Whether this request may be stored, counting it when it may. */
  readonly admits: (beacon: Beacon, c: Context) => boolean
}

const WINDOW = {
  windowMs: ANALYTICS_BEACON_RATE_LIMIT.windowSeconds * 1000,
  maxRequests: ANALYTICS_BEACON_RATE_LIMIT.perAddress,
} as const

/** Build one fresh set of beacon budgets. */
export const createBeaconLimits = (): BeaconLimits => {
  const windows = createSlidingWindowLimiter()
  return {
    admits: (beacon, c) =>
      !windows.consume(`${beacon}:${getRequestRateLimitKey(c)}`, WINDOW).limited,
  }
}
