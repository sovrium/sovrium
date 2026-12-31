/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` — how long an `instance/health` step
 * waits for a supervised app to answer, in milliseconds. Unset is 10000; a
 * whole number from 100 to 60000. The probe asks again until the app answers
 * or this runs out. A malformed value refuses the boot, naming the variable
 * and the value.
 */

type Env = Readonly<Record<string, string | undefined>>

/** The variable's name. */
export const SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS_VAR = 'SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS'

/** The wait when the variable is unset: ten seconds. */
export const DEFAULT_INSTANCE_HEALTH_TIMEOUT_MS = 10_000

const MIN_TIMEOUT_MS = 100
const MAX_TIMEOUT_MS = 60_000

const rawOf = (env: Env): string => env[SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS_VAR]?.trim() ?? ''

const readWait = (raw: string): number | undefined => {
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= MIN_TIMEOUT_MS && value <= MAX_TIMEOUT_MS ? value : undefined
}

/**
 * Read the wait at boot. Unset, empty or blank is the default.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 100 to 60000.
 */
export const parseSovriumInstanceHealthTimeoutMs = (env: Env): number => {
  const raw = rawOf(env)
  if (raw === '') return DEFAULT_INSTANCE_HEALTH_TIMEOUT_MS
  const value = readWait(raw)
  if (value === undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS_VAR} must be a whole number of milliseconds between ${String(MIN_TIMEOUT_MS)} and ${String(MAX_TIMEOUT_MS)}; "${raw}" is not one.`
    )
  }
  return value
}

/** The wait for a probe under way: the variable's value, else the default. Never throws. */
export const resolveInstanceHealthTimeoutMs = (env: Env): number =>
  readWait(rawOf(env)) ?? DEFAULT_INSTANCE_HEALTH_TIMEOUT_MS
