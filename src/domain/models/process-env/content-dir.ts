/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A read-only `process.env`-shaped map. */
type EnvRecord = Readonly<Record<string, string | undefined>>

/**
 * `SOVRIUM_CONTENT_DIR`: the directory a page's relative content paths
 * (`contentDir`, a markdown `file`) resolve against, or `undefined` when it is
 * unset or empty, where the caller falls back to the working directory.
 *
 * `sovrium start` sets it to the config file's directory when the operator did
 * not, so a config run from another directory still finds its content.
 */
export const declaredContentDir = (env: EnvRecord): string | undefined => {
  const declared = env['SOVRIUM_CONTENT_DIR']
  return typeof declared === 'string' && declared.length > 0 ? declared : undefined
}
