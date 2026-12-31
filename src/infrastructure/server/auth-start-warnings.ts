/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The start lines about sign-in settings an operator has yet to give: a single
 * sign-on provider left off by an unset `$env.` value, a social sign-in
 * provider left off by an unset client id or secret, and wallet sign-in
 * without `BASE_URL`. Each is said once per boot, never on a `--watch` reload,
 * and names variables only, never a value. Nothing here refuses a start.
 */

import { getStrategy } from '@/domain/models/app/auth'
import { offSocialProviderWarnings } from '@/domain/models/app/auth/sso/social-provider-service'
import { offSsoProviderWarnings } from '@/domain/models/app/auth/sso/sso-service'
import {
  walletStartWarning,
  walletStrategyOf,
} from '@/domain/models/app/auth/wallet-sign-in-service'
import { buildEnvLookup } from '@/domain/models/app/env-reference-service'
import { walletServesWithoutBaseUrl } from '@/infrastructure/auth/better-auth/plugins/own-machine-origin'
import { logWarning } from '@/infrastructure/logging/logger'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { ServerListener } from '@/infrastructure/process/developer-server'
import type { ServerConfig } from '@/infrastructure/server/server-config'

/**
 * Name, once at boot, each single sign-on provider that is off because an
 * `$env.` value it reads is not set, with the variables to set and never a
 * value. Nothing is refused: a template boots before its operator has an
 * identity provider, and the provider stays off until then.
 */
export const warnOffSsoProviders = (config: ServerConfig, env: ProcessEnvShape): void => {
  if (config.reload) return
  const envLookup = buildEnvLookup(config.app.env, env)
  offSsoProviderWarnings(config.app.auth?.sso ?? [], envLookup).forEach((line) => logWarning(line))
}

/**
 * Name, once at boot, each social sign-in provider the `oauth` strategy lists
 * that is off because its client id or secret is unset, empty or only spaces,
 * with the variables to set and never a value. Nothing is refused: the
 * provider stays off, its button undrawn and its sign-in answering 404.
 */
export const warnOffSocialProviders = (config: ServerConfig, env: ProcessEnvShape): void => {
  if (config.reload) return
  const providers = getStrategy(config.app.auth, 'oauth')?.providers ?? []
  offSocialProviderWarnings(providers, env).forEach((line) => logWarning(line))
}

/**
 * Say once at boot what wallet sign-in does while `BASE_URL` is unset, by the
 * reading its routes make (`walletServesWithoutBaseUrl`): served in a dev
 * session on the developer's own server, off everywhere else.
 */
export const warnWalletWithoutBaseUrl = (
  config: ServerConfig,
  baseUrl: string | undefined,
  listener: ServerListener
): void => {
  if (config.reload || baseUrl !== undefined) return
  if (walletStrategyOf({ auth: config.app.auth }) !== undefined) {
    logWarning(walletStartWarning(walletServesWithoutBaseUrl(listener)))
  }
}
