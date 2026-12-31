/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * OAuth Provider Schema
 *
 * The social sign-in providers an app may name. The list is closed, so a
 * mistyped name fails validation instead of being ignored at boot; any other
 * identity provider is declared as an OpenID Connect provider under
 * `auth.sso`.
 *
 * Credentials are loaded from environment variables:
 * - {PROVIDER}_CLIENT_ID (e.g., GOOGLE_CLIENT_ID)
 * - {PROVIDER}_CLIENT_SECRET (e.g., GOOGLE_CLIENT_SECRET)
 *
 * Some providers never prove an address (Atlassian, Facebook, Figma, Notion,
 * Spotify, Zoom): the accounts they make hold an unproved address, and the app's
 * `allowedEmailDomains` list cannot be declared beside them. A provider that
 * returns no address makes no account.
 *
 * @example
 * ```typescript
 * const providers = ['google', 'github', 'apple', 'discord']
 * ```
 */
export const OAuthProviderSchema = Schema.Literals([
  'google',
  'github',
  'microsoft',
  'slack',
  'gitlab',
  'apple',
  'atlassian',
  'discord',
  'dropbox',
  'facebook',
  'figma',
  'kakao',
  'linkedin',
  'notion',
  'salesforce',
  'spotify',
  'twitch',
  'twitter',
  'zoom',
]).pipe(
  Schema.annotate({
    title: 'OAuth Provider',
    description: 'Supported OAuth providers for social login',
  })
)

/** @public */
export type OAuthProvider = Schema.Schema.Type<typeof OAuthProviderSchema>
