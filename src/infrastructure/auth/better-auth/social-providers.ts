/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getStrategy } from '@/domain/models/app/auth'
import { isSignUpOpen } from '@/domain/models/app/auth/sign-up-service'
import { socialProvidersOn } from '@/domain/models/app/auth/sso/social-provider-service'
import type { Auth } from '@/domain/models/app/auth'

/**
 * Build socialProviders configuration from auth config
 *
 * Credentials are loaded from environment variables using the pattern:
 * - {PROVIDER}_CLIENT_ID (e.g., GOOGLE_CLIENT_ID)
 * - {PROVIDER}_CLIENT_SECRET (e.g., GOOGLE_CLIENT_SECRET)
 * A provider either of whose variables is unset, empty or only spaces is off
 * (`isSocialProviderOn`) and is left out, so its sign-in and its callback answer
 * as for a provider never listed.
 * Sign-up is closed unless `auth.allowSignUp: true`: while closed, each provider
 * refuses identities without an account.
 */
export const buildSocialProviders = (
  authConfig?: Auth,
  env: Readonly<Record<string, string | undefined>> = process.env
) => {
  const oauthStrategy = getStrategy(authConfig, 'oauth')
  if (!oauthStrategy?.providers) return {}

  return socialProvidersOn(oauthStrategy.providers, env).reduce(
    (providers, provider) => {
      const envVarPrefix = provider.toUpperCase()
      return {
        ...providers,
        [provider]: {
          clientId: env[`${envVarPrefix}_CLIENT_ID`] ?? '',
          clientSecret: env[`${envVarPrefix}_CLIENT_SECRET`] ?? '',
          disableSignUp: !isSignUpOpen(authConfig), // every door, not just the form
        },
      }
    },
    {} as Record<string, { clientId: string; clientSecret: string; disableSignUp: boolean }>
  )
}
