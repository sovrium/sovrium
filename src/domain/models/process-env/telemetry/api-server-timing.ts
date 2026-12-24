/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_API_SERVER_TIMING` — whether an API answer carries a
 * `Server-Timing` header: `queue` (how long the request waited its turn),
 * `db` (how long the database worked for it) and `total`.
 *
 * Off by default: the figures tell any caller how busy the instance is, which
 * an operator turns on while measuring (a staging instance, a load test), not
 * by default. `on` turns it on; unset, blank or `off` leaves it off; any other
 * value refuses the start, naming the variable. Page answers keep their own
 * header (`SOVRIUM_SERVER_TIMING`). Read once at start.
 */

/** The variable's name. */
export const API_SERVER_TIMING_VARIABLE = 'SOVRIUM_API_SERVER_TIMING'

/** The refusal of a value other than `on` or `off`, or `undefined` when accepted or unset. */
export const apiServerTimingRefusal = (raw: string | undefined): string | undefined => {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === '' || value === 'on' || value === 'off') return undefined
  return `${API_SERVER_TIMING_VARIABLE}: "${(raw ?? '').trim()}" is not accepted; write on or off, or unset it.`
}

/**
 * Whether API answers carry the header.
 *
 * @throws Error naming the variable when its value is neither `on` nor `off`;
 *   the boot check surfaces it before the port binds.
 */
export const parseApiServerTiming = (
  env: Readonly<Record<string, string | undefined>>
): boolean => {
  const raw = env[API_SERVER_TIMING_VARIABLE]
  const refusal = apiServerTimingRefusal(raw)
  // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
  if (refusal !== undefined) throw new Error(refusal)
  return (raw ?? '').trim().toLowerCase() === 'on'
}

/** Whether API answers carry the header, never throwing: a refused value reads as off. */
export const declaredApiServerTiming = (
  env: Readonly<Record<string, string | undefined>>
): boolean =>
  apiServerTimingRefusal(env[API_SERVER_TIMING_VARIABLE]) === undefined && parseApiServerTiming(env)
