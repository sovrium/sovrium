/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_CODE_READ_MODEL_CONCURRENCY` — the most `code` read-model runs one
 * instance runs at once. Unset, it is the number of CPU cores the process may
 * use, and never fewer than 2. A `query` read model runs no code and takes no
 * slot.
 *
 * Like every bound on what readers may cost the host, it is the operator's,
 * never the app's. A malformed value refuses the boot, naming the variable and
 * the value, rather than falling back to a ceiling the operator meant to change.
 */

/** The variable's name. */
export const SOVRIUM_CODE_READ_MODEL_CONCURRENCY_VAR = 'SOVRIUM_CODE_READ_MODEL_CONCURRENCY'

/** The fewest slots an instance runs with when the variable is unset. */
export const MIN_DEFAULT_CODE_READ_MODEL_SLOTS = 2

const MAX_SLOTS = 1024

type Env = Readonly<Record<string, string | undefined>>

/** The variable's value when it is a whole number from 1 to 1024, else `undefined`. */
const readSlots = (env: Env): number | undefined => {
  const raw = env[SOVRIUM_CODE_READ_MODEL_CONCURRENCY_VAR]?.trim() ?? ''
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= 1 && value <= MAX_SLOTS ? value : undefined
}

/**
 * Check `SOVRIUM_CODE_READ_MODEL_CONCURRENCY` at boot. Unset, empty or blank
 * is accepted (the default applies).
 *
 * @throws Error naming the variable and the value when it is not a whole
 *   number from 1 to 1024.
 */
export const parseCodeReadModelConcurrency = (env: Env): number | undefined => {
  const raw = env[SOVRIUM_CODE_READ_MODEL_CONCURRENCY_VAR]?.trim() ?? ''
  if (raw === '') return undefined
  const value = readSlots(env)
  if (value === undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${SOVRIUM_CODE_READ_MODEL_CONCURRENCY_VAR} must be a whole number between 1 and ${String(MAX_SLOTS)}; "${raw}" is not one.`
    )
  }
  return value
}

/**
 * The code runs an instance runs at once: the variable's value, else the CPU
 * cores the process may use (`cores`), at least 2. Never throws: the boot
 * refused a malformed value.
 */
export const resolveCodeReadModelSlots = (env: Env, cores: number): number =>
  readSlots(env) ?? Math.max(MIN_DEFAULT_CODE_READ_MODEL_SLOTS, Math.floor(cores))
