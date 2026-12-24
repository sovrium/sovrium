/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { organization } from 'better-auth/plugins'
import type { Auth } from '@/domain/models/app/auth'

/**
 * How many accounts the app's organisation may hold: no ceiling.
 *
 * Better Auth caps an organisation at 100 members unless told otherwise, and
 * refuses the 101st member an invitation or an administrator adds. In Sovrium
 * the organisation is the whole app, so that default would cap every app at
 * 100 accounts reachable through those roads, by accident. Who may hold an
 * account is decided by sign-up, invitations and the allowed domains, never
 * by a count. A function, not a number, on purpose: the plugin then keeps its
 * own page size of 100 when it lists members, instead of reading this ceiling
 * as one.
 */
export const ORGANIZATION_MEMBERSHIP_LIMIT = (): number => Number.MAX_SAFE_INTEGER

/**
 * Build organization plugin if auth is configured
 *
 * Every Sovrium app IS exactly one Better Auth organization (1:1, non-configurable).
 * The organization is auto-created on first server start from app.name/app.slug.
 *
 * - allowUserToCreateOrganization: false — server manages the single org
 * - creatorRole: 'owner' — first user becomes org owner
 * - teams: enabled only when auth.teams.enabled is true in app schema
 *
 * Organization CRUD (create/delete/list) endpoints are not useful in 1:1 model
 * but are still available via Better Auth — the app logic enforces single-org behavior.
 */
export const buildOrganizationPlugin = (authConfig?: Auth) => {
  if (!authConfig) return []

  return [
    organization({
      allowUserToCreateOrganization: false,
      creatorRole: 'owner',
      membershipLimit: ORGANIZATION_MEMBERSHIP_LIMIT,
      // allowRemovingAllTeams: a Sovrium "group" maps 1:1 to a Better Auth
      // "team". Deleting the last group must be permitted (Better Auth
      // otherwise refuses to remove an organization's final team).
      teams: { enabled: true, allowRemovingAllTeams: true },
    }),
  ]
}
