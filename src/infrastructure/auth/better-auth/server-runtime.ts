/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The single lazy boundary between the server and the Better Auth package.
 *
 * ## Why this module exists
 *
 * Importing `better-auth` costs ~356 ms of a ~730 ms cold boot, and roughly
 * three apps in four declare no `auth:` block at all — yet every server would
 * pay for it if a module on the static boot graph named the package directly.
 * These modules need its values:
 *
 *   - `server/startup-database.ts`              → `rekeyUnreadableJwks`
 *   - `server/hono-auth-context.ts`             → `createAuthInstance`
 *   - `presentation/api/compose-api-routes.ts`  → `createAuthInstance`
 *   - `presentation/api/openapi/routes.ts`      → `createAuthInstance`
 *   - `presentation/api/auth/better-auth-routes.ts` → the `@better-auth/oauth-provider` metadata handlers
 *   - `presentation/api/mcp/`                   → `checkMcpAccessToken`, `mcpTokenChallenge`, `screenMcpAccessToken`
 *   - `presentation/api/mcp/`, `auth/auth-intercept-routes.ts` → the MCP resource's identity (`mcpResourcePath`, `mcpResourceIdentifier`, `mcpTokenIssuer`)
 *   - `presentation/api/auth/oauth-failure-doors.ts` → `isSignedAuthorizeRequest`
 *   - `presentation/api/auth/scim-store.ts`     → `runAsServerWrite`
 *   - `server/desktop-session-serving.ts`       → `makeDesktopSessionIssuer`, `endLeftoverDesktopSessions`
 *
 * Each of those uses an `import type` (erased at transpile) plus a value that
 * arrives as a PARAMETER: the composition root hands each the runtime below.
 * This module is the one place that still names the package as a value, and
 * `resolveAuthContext` (`server/hono-auth-context.ts`, called by
 * `createHonoApp`) loads it with a single `await import(...)` guarded by
 * `app.auth`.
 *
 * ## The contract
 *
 * Load this at BOOT, never at first request: `createHonoApp` awaits it while
 * building routes, so an auth-enabled app has the whole graph resident before
 * the listener binds and no request pays an import. A no-auth app never touches
 * it, and `NoAuthLayer` (`./auth-service`) covers the `Auth` tag instead.
 *
 * Nothing here may be imported STATICALLY from outside
 * `src/infrastructure/auth/better-auth/` — that would restore exactly the eager
 * edge this removes. The laziness invariant is pinned by the probe test in
 * `src/infrastructure/layers/app-layer.test.ts`.
 */

import type { createAuthInstance as CreateAuthInstance } from './auth'
import type { isSignedAuthorizeRequest as IsSignedAuthorizeRequest } from './authorize-request-signature'
import type {
  endLeftoverDesktopSessions as EndLeftoverDesktopSessions,
  makeDesktopSessionIssuer as MakeDesktopSessionIssuer,
} from './desktop-session-issuer'
import type { rekeyUnreadableJwks as RekeyUnreadableJwks } from './jwks-rekey'
import type {
  mcpResourceIdentifier as McpResourceIdentifier,
  mcpResourcePath as McpResourcePath,
  mcpTokenIssuer as McpTokenIssuer,
} from './mcp-resource-identity'
import type {
  checkMcpAccessToken as CheckMcpAccessToken,
  mcpTokenChallenge as McpTokenChallenge,
} from './mcp-token-check'
import type { screenMcpAccessToken as ScreenMcpAccessToken } from './mcp-token-screen'
import type { runAsServerWrite as RunAsServerWrite } from './server-write-context'
import type {
  oauthProviderAuthServerMetadata as OauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata as OauthProviderOpenIdConfigMetadata,
} from '@better-auth/oauth-provider'

export {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from '@better-auth/oauth-provider'
export { createAuthInstance } from './auth'
export { isSignedAuthorizeRequest } from './authorize-request-signature'
export { endLeftoverDesktopSessions, makeDesktopSessionIssuer } from './desktop-session-issuer'
export { rekeyUnreadableJwks } from './jwks-rekey'
export { checkMcpAccessToken, mcpTokenChallenge } from './mcp-token-check'
export { mcpResourceIdentifier, mcpResourcePath, mcpTokenIssuer } from './mcp-resource-identity'
export { screenMcpAccessToken } from './mcp-token-screen'
export { runAsServerWrite } from './server-write-context'

/**
 * The shape a caller receives from `await import('./server-runtime')`.
 *
 * Spelled out rather than written as `typeof import('./server-runtime')`:
 * `@typescript-eslint/consistent-type-imports` forbids `import()` type
 * annotations. Each member is typed as `typeof` its type-only import above, so
 * the signatures still track upstream and only the NAMES are duplicated — a
 * missing export here is a type error at the passing call site.
 *
 * `readonly` throughout because this is passed as a parameter and
 * `functional/prefer-immutable-types` requires at least `ReadonlyShallow`; a
 * raw module namespace object reads as `Mutable`.
 */
export interface AuthRuntime {
  readonly oauthProviderAuthServerMetadata: typeof OauthProviderAuthServerMetadata
  readonly oauthProviderOpenIdConfigMetadata: typeof OauthProviderOpenIdConfigMetadata
  readonly checkMcpAccessToken: typeof CheckMcpAccessToken
  readonly mcpTokenChallenge: typeof McpTokenChallenge
  readonly screenMcpAccessToken: typeof ScreenMcpAccessToken
  readonly mcpResourcePath: typeof McpResourcePath
  readonly mcpResourceIdentifier: typeof McpResourceIdentifier
  readonly mcpTokenIssuer: typeof McpTokenIssuer
  readonly isSignedAuthorizeRequest: typeof IsSignedAuthorizeRequest
  readonly runAsServerWrite: typeof RunAsServerWrite
  readonly createAuthInstance: typeof CreateAuthInstance
  readonly rekeyUnreadableJwks: typeof RekeyUnreadableJwks
  readonly makeDesktopSessionIssuer: typeof MakeDesktopSessionIssuer
  readonly endLeftoverDesktopSessions: typeof EndLeftoverDesktopSessions
}
