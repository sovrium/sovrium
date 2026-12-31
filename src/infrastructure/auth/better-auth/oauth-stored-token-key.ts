/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The key the OAuth provider stores a code or a token it issued under: the
 * SHA-256 of the value, base64url without padding. That is its `hashed`
 * storage (`storeTokens: 'hashed'`), the library's default and the one
 * Sovrium keeps (`plugins/oauth-server.ts` sets no `storeTokens`).
 *
 * Every Sovrium read of a stored code or token row goes through this one
 * function, so a change of storage method breaks one place, not several that
 * would each silently stop finding their row.
 */
export const oauthStoredTokenKey = (value: string): string =>
  new Bun.CryptoHasher('sha256').update(value).digest('base64url')
