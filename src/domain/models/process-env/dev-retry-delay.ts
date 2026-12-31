/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_DEV_RETRY_DELAY` — make a DEVELOPMENT server wait the whole bound of
 * every retry.
 *
 * A failed call is retried after a random share of its bound (1 s, 2 s, 4 s …
 * 60 s, `kernel/time/retry-backoff.ts`), so a test can only assert that a wait
 * did not pass its bound. With `max`, every wait is its whole bound, and a test
 * can assert it from below too. `max` is the only value.
 *
 * ─── WHY A DEPLOYMENT REFUSES IT ───────────────────────────────────────────
 *
 * Retries that all wait the same time come back together, which is what the
 * jitter exists to prevent against a struggling service. So a server refuses
 * to boot while it is set — naming the variable — on the signals that refuse
 * `SOVRIUM_DEV_CLOCK`: `NODE_ENV=production`, a public origin that is not
 * loopback (the host of `BASE_URL`, else the bind), and `TRUSTED_PROXY_HOPS`.
 *
 * ─── WHY ANOTHER VALUE THROWS ──────────────────────────────────────────────
 *
 * A value read leniently would keep the random waits with no diagnostic, which
 * is exactly the state the variable exists to leave.
 *
 * Pure: the environment is a parameter.
 */

import { parseSovriumDevClock } from './dev-clock'
import { isPublicOriginEnv } from './public-origin'
import type { RetryDelayMode } from '@/domain/kernel/time/retry-backoff'

/** The variable's name, so a caller can quote it without spelling it again. */
export const SOVRIUM_DEV_RETRY_DELAY_VAR = 'SOVRIUM_DEV_RETRY_DELAY'

/** The one value the variable takes. */
const MAX = 'max'

type Env = Readonly<Record<string, string | undefined>>

/** The trimmed value, or `''` when unset or whitespace-only. */
const rawValue = (env: Env): string => env[SOVRIUM_DEV_RETRY_DELAY_VAR]?.trim() ?? ''

/** Whether the environment declares a reverse proxy (`TRUSTED_PROXY_HOPS` set). */
const declaresProxy = (env: Env): boolean => (env['TRUSTED_PROXY_HOPS']?.trim() ?? '') !== ''

/** Why a set variable is refused in this environment, or `undefined` when it is allowed. */
const deploymentRefusal = (env: Env): string | undefined => {
  if (env['NODE_ENV'] === 'production') {
    return `${SOVRIUM_DEV_RETRY_DELAY_VAR} is a development setting and is refused when NODE_ENV=production; unset it to start this server.`
  }
  if (isPublicOriginEnv(env)) {
    return `${SOVRIUM_DEV_RETRY_DELAY_VAR} is a development setting and is refused when the public origin is not loopback (BASE_URL, else the bind host); unset it to start this server.`
  }
  if (declaresProxy(env)) {
    return `${SOVRIUM_DEV_RETRY_DELAY_VAR} is a development setting and is refused when TRUSTED_PROXY_HOPS is set, since a declared reverse proxy means this instance is reached from elsewhere. Unset ${SOVRIUM_DEV_RETRY_DELAY_VAR} to start the server; TRUSTED_PROXY_HOPS can stay as it is.`
  }
  return undefined
}

/**
 * Resolve `SOVRIUM_DEV_RETRY_DELAY` at boot: `max` when set to it, `jitter`
 * when unset, empty or whitespace-only.
 *
 * @throws Error naming the variable when a deployment signal refuses it, or
 *   naming the variable and the value when the value is not `max`.
 */
export const parseSovriumDevRetryDelay = (env: Env): RetryDelayMode => {
  const raw = rawValue(env)
  if (raw === '') return 'jitter'
  const refusal = deploymentRefusal(env)
  if (refusal !== undefined) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(refusal)
  }
  if (raw !== MAX) {
    // eslint-disable-next-line functional/no-throw-statements -- a boot-time refusal: the caller turns it into a startup failure before the port binds.
    throw new Error(
      `${SOVRIUM_DEV_RETRY_DELAY_VAR} takes only the value "${MAX}" (every retry waits its whole bound); got "${raw}". Unset it to keep random waits.`
    )
  }
  return 'max'
}

/**
 * The retry wait mode, never throwing: the boot already refused a value it
 * cannot honour, so a run-time reader treats one as unset (`jitter`).
 */
export const readSovriumDevRetryDelay = (env: Env): RetryDelayMode =>
  rawValue(env) === MAX && deploymentRefusal(env) === undefined ? 'max' : 'jitter'

/**
 * Read both development seams at boot, `SOVRIUM_DEV_CLOCK` then this one, so a
 * deployed instance refuses either, naming the variable.
 *
 * @returns the pinned instant (or `undefined`) and the retry wait mode.
 * @throws Error naming the first variable the environment refuses.
 */
export const parseDevelopmentSeams = (
  env: Env
): readonly [Readonly<Date> | undefined, RetryDelayMode] => [
  parseSovriumDevClock(env),
  parseSovriumDevRetryDelay(env),
]
