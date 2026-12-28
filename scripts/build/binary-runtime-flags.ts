/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the Bun runtime inside a compiled binary carries, and which files of the
 * folder it runs in it loads at start.
 */
export const runtimeFlags = (
  env: Readonly<Record<string, string | undefined>> = process.env
): readonly string[] => [
  // EXPERIMENTAL: drops the Bun and Node APIs nothing calls, 383.6 -> 315.6 MB
  // on darwin-arm64. [internal ref] holds its evidence and exit conditions;
  // SOVRIUM_BUILD_NO_TRIM=1 builds untrimmed to rule a trim fault in or out.
  ...(env.SOVRIUM_BUILD_NO_TRIM === '1' ? [] : ['--trim']),
  // The `.env`, and never the `bunfig.toml`. Said here rather than left to a
  // default, because `--trim` moves one of them. `smoke-binary-start.ts` checks
  // both on the built binary.
  '--no-compile-autoload-bunfig',
  '--compile-autoload-dotenv',
]
