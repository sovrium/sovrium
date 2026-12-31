/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ServerFixtures } from './types'

type StartServerWithSchema = ServerFixtures['startServerWithSchema']

/**
 * Wrap `startServerWithSchema` so that its FIRST call boots on a database of its
 * own (`freshDatabase: true`) and every later call keeps that database.
 *
 * For a story folded into a longer `@regression` test whose boot happens inside
 * a helper that takes `startServerWithSchema` as an argument: hand the helper
 * `freshOnFirstBoot(startServerWithSchema)` instead of editing the helper. A
 * helper that reboots the same app (a restart, a config swap) still reboots on
 * the story's database, because only the first call is fresh.
 *
 * ```ts
 * await bootClaims(freshOnFirstBoot(startServerWithSchema), createAuthenticatedUser, executeQuery)
 * ```
 */
export const freshOnFirstBoot = (start: StartServerWithSchema): StartServerWithSchema => {
  const state = { booted: false }
  return (
    schema: Parameters<StartServerWithSchema>[0],
    options?: Parameters<StartServerWithSchema>[1]
  ) => {
    const fresh = !state.booted
    state.booted = true
    return start(schema, fresh ? { ...options, freshDatabase: true } : options)
  }
}
