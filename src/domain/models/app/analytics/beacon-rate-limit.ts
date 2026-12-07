/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many beacons one visitor address may send each analytics endpoint,
 * over a rolling window. These are the engine's figures, not the config's:
 *
 * - **`perAddress: 120`** per endpoint. Page views (`/api/analytics/collect`)
 *   and outbound clicks (`/api/analytics/click`) each have their own budget,
 *   so a page full of outbound links never uses up its page views. One person
 *   sends a few page views a minute; 120 leaves room for an office, a school or
 *   a phone network behind one address.
 * - **`windowSeconds: 60`**.
 *
 * Past the budget the beacon still answers `204` and stores nothing: a beacon
 * never shows an error on a visitor's page. `RATE_LIMIT_WINDOW_SECONDS` does
 * not change these numbers.
 */
export const ANALYTICS_BEACON_RATE_LIMIT = {
  perAddress: 120,
  windowSeconds: 60,
} as const
