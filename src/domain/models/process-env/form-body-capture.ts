/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A read-only `process.env`-shaped map. */
type EnvRecord = Readonly<Record<string, string | undefined>>

/**
 * `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`: whether this instance lets an admin
 * be shown the answers a form received. Only the exact value `true` allows it;
 * unset, empty or any other value keeps them hidden.
 */
export const isFormBodyCaptureAllowed = (env: EnvRecord): boolean =>
  env['ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED'] === 'true'
