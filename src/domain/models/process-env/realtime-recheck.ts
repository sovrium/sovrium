/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_REALTIME_RECHECK_SECONDS`: how often the server judges every open
 * live connection again — its session (signed out, revoked, past its idle or
 * absolute limit) and its access — so a change no request carries, such as a
 * session that simply ran out of time, still closes the connection.
 *
 * A shorter interval closes such a connection sooner and reads the session
 * table more often. Unset, the engine's own interval applies.
 *
 * Pure: the environment is a parameter.
 */

import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'

/** The variable's name, so a caller can quote it without spelling it again. */
export const SOVRIUM_REALTIME_RECHECK_SECONDS_VAR = 'SOVRIUM_REALTIME_RECHECK_SECONDS'

/** The longest interval the variable takes: five minutes. */
export const MAX_REALTIME_RECHECK_SECONDS = 300

/**
 * The re-check interval in milliseconds named by
 * `SOVRIUM_REALTIME_RECHECK_SECONDS`, or `undefined` (the engine's default)
 * when it is unset, blank, or not a whole number of seconds from 1 to 300.
 */
export const realtimeRecheckIntervalMs = (
  env: Readonly<Record<string, string | undefined>> = process.env
): number | undefined => {
  const seconds = parsePositiveIntEnv(env[SOVRIUM_REALTIME_RECHECK_SECONDS_VAR])
  return seconds !== undefined && seconds <= MAX_REALTIME_RECHECK_SECONDS
    ? seconds * 1000
    : undefined
}
