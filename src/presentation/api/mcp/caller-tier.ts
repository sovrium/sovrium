/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { toGrantingRole } from '@/domain/models/app/auth/roles/granting-role-service'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/**
 * The three MCP tiers an account role collapses onto, whichever credential
 * presented it (`auth.ts`), and the one question the admin-only tools ask of
 * a caller's tier.
 */

/**
 * Caller role derived from the credential. Drives `tools/list` filtering
 * downstream — viewers see no `_create / _update / _delete` tools, members
 * see a permitted subset, admins see the full surface.
 */
export type McpCallerRole = 'admin' | 'member' | 'viewer'

/** The MCP tier an admin-equivalent account role maps to. */
export const MCP_ADMIN_TIER: McpCallerRole = 'admin'

/**
 * Is this caller on the MCP `admin` tier — the tier every admin-equivalent
 * account role maps to ({@link mapUserRoleToMcpRole}) — and admitted to the
 * admin plane? The admin-only tools (admin reads, internals, audit list,
 * config) ask this, never the raw account role, so a caller held for a passkey
 * (`heldForPasskey`) is refused them all at this one point.
 */
export const isAdminTierCaller = (caller: {
  readonly role: McpCallerRole
  readonly heldForPasskey?: boolean
}): boolean => caller.role === MCP_ADMIN_TIER && caller.heldForPasskey !== true

/**
 * Collapse an account role onto the three MCP tiers, or `undefined` when the
 * stored role grants nothing.
 *
 * The `admin` tier is every ADMIN-EQUIVALENT role — the built-in `admin` and
 * the app's top role (`isAdminEquivalent`) — so the app's highest operator is
 * offered the admin-only internals, audit and config tools exactly as the
 * built-in `admin` is. Every other declared role reads as `member`; a table's
 * own grants are judged on `accountRole`, never on this tier. A role absent,
 * empty or outside the app's vocabulary (`toGrantingRole`) maps to NO tier and
 * the caller is refused, never read as `member`.
 */
export const mapUserRoleToMcpRole = (
  role: string | null | undefined,
  app: AdminRoleResolvable
): McpCallerRole | undefined => {
  const granting = toGrantingRole(role, app)
  if (granting === NO_GRANT_ROLE) return undefined
  if (isAdminEquivalent(granting, app)) return MCP_ADMIN_TIER
  return granting === 'viewer' ? 'viewer' : 'member'
}
