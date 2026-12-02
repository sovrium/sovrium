/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many config versions a data directory keeps (`<dataDir>/history/`).
 *
 * Read beside `parseDataDir` because it sizes a directory inside the data
 * directory. A count rather than a time window: one rule an operator can reason
 * about, and one that bounds the disk where a window does not.
 */

/** The count kept when the variable is unset, blank or unusable. */
export const DEFAULT_CONFIG_HISTORY_LIMIT = 20

/** The highest count the variable accepts. */
export const MAX_CONFIG_HISTORY_LIMIT = 500

/** The one line an unusable value costs. Never a start refusal. */
export const CONFIG_HISTORY_LIMIT_WARNING = `SOVRIUM_CONFIG_HISTORY_LIMIT must be a whole number from 0 to ${String(MAX_CONFIG_HISTORY_LIMIT)}; keeping the default of ${String(DEFAULT_CONFIG_HISTORY_LIMIT)}.`

/** The limit in force, and the warning to print when the value given was refused. */
export interface ConfigHistoryLimit {
  readonly limit: number
  readonly warning?: string
}

/**
 * Read `SOVRIUM_CONFIG_HISTORY_LIMIT`: a whole number from 0 (record nothing)
 * to 500, written in digits. Unset or blank keeps the default silently; any
 * other value keeps the default and says so, because a typo in a limit must
 * never stop a server.
 *
 * Digits only, at most three: `0x10`, `1e2`, `+3`, `500.0`, ` 5` and `-0` all
 * parse as numbers somewhere, and none of them is what an operator types for a
 * count, so each is refused rather than read.
 */
export const resolveHistoryLimit = (
  env: Readonly<Record<string, string | undefined>>
): ConfigHistoryLimit => {
  const raw = env['SOVRIUM_CONFIG_HISTORY_LIMIT']
  if (raw === undefined || raw.trim() === '') return { limit: DEFAULT_CONFIG_HISTORY_LIMIT }
  const value = /^\d{1,3}$/.test(raw) ? Number(raw) : Number.NaN
  return value >= 0 && value <= MAX_CONFIG_HISTORY_LIMIT
    ? { limit: value }
    : { limit: DEFAULT_CONFIG_HISTORY_LIMIT, warning: CONFIG_HISTORY_LIMIT_WARNING }
}
