/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The MCP endpoint's OAuth IDENTITY — origin, resource identifier, issuer, and
 * the confidential client the resource server authenticates as.
 *
 * Kept apart from `mcp-resource-server.ts`, and
 * the split is the whole point of the file. Everything here is PURE: it reads
 * `process.env` and derives a secret from the instance root secret, and it
 * touches no database. {@link
 * import('./mcp-resource-server').seedMcpResourceServerClient} holds the live
 * `db` handle — so in one module, a request-path file that only needs to know
 * its own issuer (`mcp-token-check.ts`) would import a seeder, and
 * with it the database barrel. Two modules are cheaper than a port for "what is
 * my own origin string", which would be ceremony around three string
 * concatenations.
 *
 * Both halves exist because `mcp()` issues **JWT** access tokens. A JWT is
 * self-contained: it has no `oauth_access_token` row, and the provider's own
 * `/oauth2/revoke` answers `unsupported_token_type` for one, saying in as many
 * words that it "cannot be revoked server-side". Verifying such a token against
 * the JWKS alone would therefore keep honouring it after the user signed out.
 *
 * Introspection is the control that does see a sign-out: the provider re-reads
 * the token's `sid` claim against the live session row and reports
 * `active: false` once it is gone. Sovrium routes every MCP request through it
 * rather than adding a hand-rolled database predicate of its own.
 */

import {
  mcpMountPathOf,
  mcpResourceIdentifierOf,
  mcpTokenIssuerOf,
} from '@/domain/models/process-env/mcp-mount-path'
import { preBindOrigin } from '@/domain/models/process-env/server'
import { deriveSubkey } from '@/infrastructure/crypto/root-secret'

/**
 * The path the MCP endpoint is mounted at (`MCP_MOUNT_PATH`, default `/mcp`):
 * {@link mcpMountPathOf} over this process's environment, the one reading the
 * mount, the resource identifier and the console's instance read all share.
 */
export const mcpResourcePath = (): string => mcpMountPathOf(process.env)

/**
 * The server's own origin, resolved exactly the way `createAuthInstance`
 * resolves Better Auth's `baseURL` — the two must agree, because the `iss` of
 * every token the provider mints is derived from that same value.
 */
export const resolveAuthOrigin = (): string => preBindOrigin(process.env)

/**
 * Canonical RFC 8707 / RFC 9728 protected-resource identifier for this instance's MCP
 * endpoint: the origin plus the mount path (`<origin>/mcp` with the default mount).
 * Tokens already issued are bound to it, so the default never changes.
 *
 * `mcp()` needs it at plugin-construction time, so it cannot be derived from a
 * request. It is the value bound into every issued token's `aud`, so the
 * resource server must expect exactly this string and nothing request-derived.
 */
export const mcpResourceIdentifier = (): string => mcpResourceIdentifierOf(process.env)

/**
 * The MCP protected resource as the OAuth provider is configured with it. The
 * boot seeds the same entry before it links the resource server's client to
 * it, so both writers of the row agree on every value.
 */
export const mcpProtectedResource = (): {
  readonly identifier: string
  readonly name: string
  readonly accessTokenTtl: number
} => ({
  identifier: mcpResourceIdentifier(),
  name: 'Sovrium MCP server',
  // Short on purpose: a `client_credentials` token has no session to check,
  // so expiry is the only control over it.
  accessTokenTtl: 900, // 15 minutes
})

/**
 * The issuer every access token carries. Better Auth mounts under its
 * `basePath`, so its resolved `baseURL` — and therefore the `iss` claim — is the
 * origin plus `/api/auth`, not the bare origin.
 */
export const mcpTokenIssuer = (): string => mcpTokenIssuerOf(process.env)

/**
 * Credentials for the resource server's own confidential OAuth client.
 *
 * Derived from the instance root secret rather than read from env: an operator
 * who has to invent and distribute a client secret before MCP works has lost
 * the zero-config property for a credential only the server ever uses. The
 * `purpose` string is the scrypt salt and must stay stable forever — changing
 * it rotates the secret and orphans the seeded row.
 */
export const mcpResourceServerCredentials = (): {
  readonly clientId: string
  readonly clientSecret: string
} => ({
  clientId: 'sovrium-mcp-resource-server',
  clientSecret: deriveSubkey('mcp-resource-server-client-secret').toString('base64url'),
})

/**
 * Hash a client secret to the form the OAuth provider stores.
 *
 * Mirrors the provider's `defaultHasher` (SHA-256, base64url, no padding),
 * which is what `storeClientSecret` applies under the default `"hashed"`
 * strategy. Seeding a plaintext secret would make every introspection fail
 * client authentication.
 */
export const hashOAuthClientSecret = async (secret: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return Buffer.from(digest).toString('base64url')
}
