/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { type Context } from 'hono'
import { findTokenSubject } from '@/application/use-cases/auth/oauth-caller-standing'
import { scopesOfClaim } from '@/domain/models/app/auth/mcp-oauth-scope-service'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { isHeldForPasskey } from '@/presentation/api/mcp/admin-passkey-proof'
import { MCP_ADMIN_TIER, mapUserRoleToMcpRole } from '@/presentation/api/mcp/caller-tier'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import type { McpCaller } from '@/presentation/api/mcp/auth'
import type {
  OAuthSubject,
  OAuthSubjectRow,
} from '@/presentation/api/runtime/oauth-caller-standing'
import type { JWTPayload } from 'jose'

/**
 * The role bridge of the `/mcp` OAuth path (`auth.ts`): upstream hands back
 * verified access-token claims, not a user record, and Sovrium's RBAC is keyed
 * on `auth.user.role`, so the token's subject is resolved here.
 */

/**
 * Turn verified access-token claims into the `{ role, userId }` the MCP layer
 * runs on. `role` drives `tools/list` filtering; `userId` drives row-level
 * `user_access` enforcement at `tools/call` time.
 *
 * **This fails closed, and that is the whole point of it.** Upstream returns
 * claims, not a user record, so the subject has to be resolved here. If the
 * `sub` claim is missing, does not name a user row, or the lookup throws, the
 * caller is REJECTED. So is a subject whose row holds no role the app may judge
 * it on (absent, empty, or undeclared): `mapUserRoleToMcpRole` maps it to no
 * tier, as `buildGetSession` maps it to no grant, rather than to `member`.
 */
export const bridgeClaimsToCaller = async (
  c: Context,
  claims: Readonly<JWTPayload>,
  app: AdminRoleResolvable
): Promise<{ readonly caller: McpCaller; readonly row: OAuthSubject } | undefined> => {
  const subject = typeof claims.sub === 'string' && claims.sub.length > 0 ? claims.sub : undefined
  if (subject === undefined) return undefined

  // `findUserRole`, not `getUserRole`. The two differ on exactly the case this
  // function turns on: `getUserRole` answers `undefined` for BOTH "no such
  // user" and "a user whose role column is NULL", and collapsing them here
  // would promote an unidentifiable subject to the `member` default below. The
  // narrower method keeps the absent ROW distinguishable from the absent ROLE.
  const lookup = findTokenSubject(subject).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[mcp-auth] subject role lookup failed', cause))
    ),
    // effect-swallow: a lookup failure leaves the caller unidentified, which is
    // the same position as an unknown subject. Surfaced as 401 rather than 500
    // so a database blip does not leak infrastructure detail to MCP clients.
    // The cause is logged above, so the blip is not invisible to an operator.
    Effect.orElseSucceed((): OAuthSubjectRow | undefined => undefined)
  )

  const row = await runDomainPromise(c as Context, lookup)
  // No user row for this subject: reject. Do NOT fall back to a role.
  if (row === undefined) return undefined
  const role = mapUserRoleToMcpRole(row.role ?? undefined, app)
  if (role === undefined) return undefined // a role that grants nothing: refused
  const sid = typeof claims['sid'] === 'string' ? claims['sid'] : undefined
  const heldForPasskey = role === MCP_ADMIN_TIER && (await isHeldForPasskey(c, app, sid))
  return {
    caller: {
      ...{ role, userId: subject, accountRole: row.role ?? undefined, heldForPasskey },
      credential: 'oauth',
      scopes: scopesOfClaim(claims['scope']),
    },
    row: { ...row, id: subject },
  }
}
