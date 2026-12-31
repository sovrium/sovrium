/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { organization } from 'better-auth/plugins'
import { memberAc, ownerAc } from 'better-auth/plugins/organization/access'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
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
 * What changes for an app serving customer organisations (`auth.organizations`):
 *
 * - an organisation is closed by the engine, never deleted by the library;
 * - the two roles are `owner` and `member`: the library's third, `admin`, and
 *   roles written at run time do not exist;
 * - a new organisation gets no team: groups are the app's, kept apart.
 */
const CUSTOMER_ORGANIZATIONS_OPTIONS = {
  disableOrganizationDeletion: true,
  roles: { owner: ownerAc, member: memberAc },
  dynamicAccessControl: { enabled: false },
} as const

/**
 * Build organization plugin if auth is configured
 *
 * An app is one Better Auth organization, auto-created on first server start
 * from app.name/app.slug. An app declaring `auth.organizations` has one more
 * per customer ({@link CUSTOMER_ORGANIZATIONS_OPTIONS}); the first one then
 * only holds the app's groups.
 *
 * - allowUserToCreateOrganization: false — server manages the single org
 * - creatorRole: 'owner' — first user becomes org owner
 * - teams: enabled only when auth.teams.enabled is true in app schema
 *
 * Organization CRUD (create/delete/list) endpoints are not useful in 1:1 model
 * but are still available via Better Auth — the app logic enforces single-org behavior.
 * With customer organisations every one of them is closed ({@link closedOrganizationPaths}).
 */
export const buildOrganizationPlugin = (authConfig?: Auth) => {
  if (!authConfig) return []
  const servesCustomers = servesOrganizations({ auth: authConfig })

  return [
    organization({
      allowUserToCreateOrganization: false,
      creatorRole: 'owner',
      membershipLimit: ORGANIZATION_MEMBERSHIP_LIMIT,
      // allowRemovingAllTeams: a Sovrium "group" maps 1:1 to a Better Auth
      // "team". Deleting the last group must be permitted (Better Auth
      // otherwise refuses to remove an organization's final team).
      teams: {
        enabled: true,
        allowRemovingAllTeams: true,
        ...(servesCustomers ? { defaultTeam: { enabled: false } } : {}),
      },
      ...(servesCustomers ? CUSTOMER_ORGANIZATIONS_OPTIONS : {}),
    }),
  ]
}

/** Where the library serves its organisation routes, and where the engine closes them. */
export const ORGANIZATION_PLUGIN_PREFIX = '/organization/'

/**
 * The library's organisation routes, by path, in an app serving customer
 * organisations: all closed, read off the plugin as installed so a route an
 * upgrade adds is closed with the others. The engine calls them on the server,
 * after checking who asks (`organization-engine.ts`). None in any other app.
 *
 * The whole prefix is refused ahead of the library's router
 * (`presentation/api/auth/better-auth-routes.ts`); this list stands behind it.
 */
export const closedOrganizationPaths = (authConfig?: Auth): readonly string[] => {
  if (authConfig === undefined || !servesOrganizations({ auth: authConfig })) return []
  return buildOrganizationPlugin(authConfig).flatMap((plugin) =>
    Object.values(plugin.endpoints)
      .map((endpoint) => (endpoint as { readonly path?: string }).path)
      .filter((path): path is string => path?.startsWith(ORGANIZATION_PLUGIN_PREFIX) === true)
  )
}
