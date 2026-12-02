/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` — the largest file one `transfer`
 * step moves to or from a file server, in bytes. Unset is 104857600
 * (100 MiB); 1024 to 268435456 (256 MiB): a download is held in memory while
 * it is stored. A download fails as its bytes pass it; an upload larger than
 * it is refused before connecting. A malformed value
 * refuses the boot, naming the variable and the value.
 */

/** The variable's name. */
export const SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR = 'SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES'

/** The bound when the variable is unset: 100 MiB. */
export const DEFAULT_MAX_TRANSFER_BYTES = 104_857_600

const MIN_TRANSFER_BYTES = 1024
const MAX_TRANSFER_BYTES = 268_435_456

const rawOf = (env: Readonly<Record<string, string | undefined>>): string =>
  env[SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR]?.trim() ?? ''

const readBound = (raw: string): number | undefined => {
  const value = Number(raw)
  return /^\d+$/.test(raw) && value >= MIN_TRANSFER_BYTES && value <= MAX_TRANSFER_BYTES
    ? value
    : undefined
}

/**
 * Read the bound at boot. Unset, empty or blank is the default.
 *
 * @throws Error naming the variable and the value when it is not a whole number
 *   from 1024 to 268435456.
 */
export const parseSovriumAutomationMaxTransferBytes = (
  env: Readonly<Record<string, string | undefined>>
): number => {
  const raw = rawOf(env)
  if (raw === '') return DEFAULT_MAX_TRANSFER_BYTES
  const value = readBound(raw)
  if (value === undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES_VAR} must be a whole number between ${String(MIN_TRANSFER_BYTES)} and ${String(MAX_TRANSFER_BYTES)}; "${raw}" is not one.`
    )
  }
  return value
}

/** The bound for a step under way: the variable's value, else the default. Never throws. */
export const resolveAutomationMaxTransferBytes = (
  env: Readonly<Record<string, string | undefined>>
): number => readBound(rawOf(env)) ?? DEFAULT_MAX_TRANSFER_BYTES
