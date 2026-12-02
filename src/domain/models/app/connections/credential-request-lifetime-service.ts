/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How long a connection's credential request link stays usable: `expiresIn`
 * as an admin writes it, hours (`48h`) or days (`3d`), from one hour to
 * seven days, 72 hours when it says nothing. Pure.
 */

const HOUR_MS = 3_600_000

/** The shortest a link may live: one hour. */
export const MIN_CREDENTIAL_REQUEST_LIFETIME_MS = HOUR_MS

/** The longest a link may live: seven days. */
export const MAX_CREDENTIAL_REQUEST_LIFETIME_MS = 7 * 24 * HOUR_MS

/** The lifetime when the admin names none: 72 hours. */
export const DEFAULT_CREDENTIAL_REQUEST_LIFETIME_MS = 72 * HOUR_MS

/**
 * The lifetime `expiresIn` names in milliseconds, or `undefined` when it is
 * not hours or days, or falls outside one hour to seven days.
 */
export const credentialRequestLifetimeMs = (expiresIn: string | undefined): number | undefined => {
  if (expiresIn === undefined) return DEFAULT_CREDENTIAL_REQUEST_LIFETIME_MS
  const unit = expiresIn.slice(-1)
  const count = expiresIn.slice(0, -1)
  if ((unit !== 'h' && unit !== 'd') || !/^[1-9]\d{0,2}$/.test(count)) return undefined
  const ms = Number(count) * (unit === 'h' ? HOUR_MS : 24 * HOUR_MS)
  return ms >= MIN_CREDENTIAL_REQUEST_LIFETIME_MS && ms <= MAX_CREDENTIAL_REQUEST_LIFETIME_MS
    ? ms
    : undefined
}
