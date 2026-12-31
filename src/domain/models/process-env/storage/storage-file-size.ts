/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The largest file the instance stores when `STORAGE_MAX_FILE_SIZE` is unset: 100 MB. */
export const DEFAULT_MAX_FILE_SIZE = 104_857_600

/**
 * The instance's size cap in bytes, which a file stored in no bucket is held
 * to: `STORAGE_MAX_FILE_SIZE`, else the 100 MB default; `undefined` when the
 * variable names no positive size.
 */
export const resolveGlobalMaxFileSize = (
  env: Readonly<Record<string, string | undefined>>
): number | undefined => {
  const globalMaxEnv = env['STORAGE_MAX_FILE_SIZE']
  const globalMax = globalMaxEnv ? parseInt(globalMaxEnv, 10) : DEFAULT_MAX_FILE_SIZE
  return Number.isFinite(globalMax) && globalMax > 0 ? globalMax : undefined
}
