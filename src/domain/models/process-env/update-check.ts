/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a server makes its automatic release check — after it starts, then
 * once a day: the newest release and the published security advisories.
 *
 * One switch, three values, read in any letter case:
 * - `SOVRIUM_DISABLE_NETWORK=1` turns it off, before anything else;
 * - `off` turns it off;
 * - `on` turns it on, even on a development build;
 * - unset, empty, `auto` (or any other value) means on for a released binary
 *   and off for a development build, whose `-dev+<sha>` version no release can
 *   be compared with, so a run from source stays quiet.
 *
 * The switch governs the automatic check only: `sovrium update --check` is an
 * explicit request and checks whatever it says. Pure: the environment and
 * whether this is a development build are parameters, the caller reads the
 * build stamp. That second one is a question, asked only when the switch
 * leaves the answer to the build (`auto`), so `off`, `on` and a disabled
 * network never pay for it.
 */

type Env = Readonly<Record<string, string | undefined>>

/** The switch of the automatic release check: `off`, `on` or `auto` (the default). */
export const SOVRIUM_UPDATE_CHECK_VAR = 'SOVRIUM_UPDATE_CHECK'

/** Every network call off, the release check included. */
export const SOVRIUM_DISABLE_NETWORK_VAR = 'SOVRIUM_DISABLE_NETWORK'

/** Whether every network call is disabled (`SOVRIUM_DISABLE_NETWORK=1`). */
export const isNetworkDisabled = (env: Env): boolean => env[SOVRIUM_DISABLE_NETWORK_VAR] === '1'

/** Whether the automatic release check runs, for this environment and build. */
export const resolveUpdateCheck = (
  env: Env,
  build: { readonly isDevBuild: () => boolean }
): boolean => {
  if (isNetworkDisabled(env)) return false
  const value = (env[SOVRIUM_UPDATE_CHECK_VAR] ?? '').trim().toLowerCase()
  if (value === 'off') return false
  if (value === 'on') return true
  return !build.isDevBuild()
}
