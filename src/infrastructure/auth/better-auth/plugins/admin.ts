/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { admin } from 'better-auth/plugins'
import { adminAc, userAc } from 'better-auth/plugins/admin/access'
import { assignableRoleNames, isAdminEquivalent } from '@/domain/models/app/auth/roles'
import type { Auth } from '@/domain/models/app/auth'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/**
 * Admin plugin configuration of the auth instance.
 *
 * Only `defaultRole` is configurable. Two plausible fields are deliberately
 * absent because both would be inert:
 *
 * - `firstUserAdmin: true` would never be read. It does not exist in Better Auth
 *   (0 occurrences in the vendored source); upstream assigns
 *   `role: defaultRole ?? 'user'` to every sign-up unconditionally. The first
 *   registrant does not become an admin. A user reaches `role='admin'` only
 *   via `bootstrapAdmin` (`AUTH_ADMIN_EMAIL`/`AUTH_ADMIN_PASSWORD`), an
 *   existing admin calling `POST /admin/set-role`, or a direct DB write.
 * - `impersonation: false` could only choose between
 *   `impersonationSessionDuration: undefined` and `60 * 60`, and upstream
 *   already defaults an absent duration to one hour — so both branches are the
 *   same behaviour, and neither disables impersonation. A boolean named
 *   `impersonation` that does not disable impersonation is worse than no field
 *   at all: impersonation IS always on when
 *   auth is configured, and `admin-user-management.md` documents it as such.
 */
export interface AdminPluginConfig {
  readonly defaultRole: string
}

/**
 * Parse admin plugin configuration from auth config
 *
 * Admin features are always enabled when auth is configured.
 * Uses `defaultRole` from auth config (defaults to 'member').
 */
export const parseAdminConfig = (authConfig?: Auth): AdminPluginConfig | undefined => {
  if (!authConfig) return undefined

  return {
    defaultRole: authConfig.defaultRole ?? 'member',
  }
}

/**
 * The access-control map handed to Better Auth's `roles` option — Sovrium's own
 * role vocabulary, projected onto the vendored plugin's permission model.
 *
 * WHY IT IS GIVEN. `hasPermission` (vendored `admin/has-permission.ts:21-24`) resolves
 * the caller's permissions with `acRoles = options.roles || defaultRoles`, and
 * `defaultRoles` has exactly two keys, `admin` and `user`. An app may name its top
 * operator role anything (`engineer`, for instance), so the map carries every role the
 * app knows: the plugin and Sovrium's own gate (`isAdminEquivalent`,
 * `better-auth-routes.ts`) then give one answer about who is an admin.
 *
 * KEYED ON `assignableRoleNames`, NOT ON A HAND-WRITTEN LIST. Supplying `roles` also arms
 * two vendored validity checks that are inert while it is absent — `set-role`
 * (`routes.ts:142-155`) and `create-user` (`routes.ts:381-387`) both reject a role that
 * is not a key of the map. Keying the map on the SAME set `validateAssignableRole`
 * accepts (`admin-role-guards.ts`) keeps those checks in step with Sovrium's own 400, by
 * construction rather than by coincidence.
 *
 * GRANTS NOTHING THE DEFAULTS DO NOT. The values are the vendored `adminAc` and `userAc`
 * objects themselves — the very two that compose `defaultRoles` — never a re-declared
 * permission set. So per role the map is a strict projection of the shipped defaults:
 *
 *   - `isAdminEquivalent` → `adminAc`, which IS `defaultRoles.admin` by reference
 *     (asserted in the co-located test, so a Better Auth bump that changes the
 *     admin grant is inherited rather than silently diverged from);
 *   - everything else → `userAc` (empty), which `authorize()` refuses as it
 *     refuses a role the map does not name.
 *
 * The built-in `admin` is always admin-equivalent (the app's highest role, and the
 * built-in admin), so no role's grant narrows below the shipped defaults.
 *
 * `impersonate-admins` is absent from `adminAc` upstream and stays absent here,
 * so the vendored impersonation-of-admins refusal is untouched.
 */
export const buildRolePermissions = (app: AdminRoleResolvable) =>
  Object.fromEntries(
    [...assignableRoleNames(app)].map((name) => [
      name,
      isAdminEquivalent(name, app) ? adminAc : userAc,
    ])
  )

/**
 * Build admin plugin if auth is configured
 *
 * The admin plugin provides:
 * - User management (list, ban, unban, impersonate)
 * - Role-based access control over {@link buildRolePermissions}
 *
 * Admin features are always enabled when auth is configured — no separate toggle.
 *
 * `adminRoles` stays pinned to `['admin']`, deliberately. It is read in exactly one place
 * at runtime (vendored `routes.ts:1240-1251`), the impersonation TARGET guard, and never
 * feeds the caller check, which reads `roles`. Its only other role is a construction-time
 * assertion that every name in it is a key of `roles`, which `assignableRoleNames`
 * satisfies because `BUILT_IN_ROLES` always contributes `admin`. Sovrium's own
 * `guardImpersonationTarget` (`admin-role-guards.ts`) refuses every `isAdminTier` target
 * from a `before` hook — a strictly wider set, running strictly earlier — so widening
 * `adminRoles` would add a second, narrower copy of that rail.
 */
export const buildAdminPlugin = (authConfig?: Auth) => {
  const config = parseAdminConfig(authConfig)
  if (!config) return []

  return [
    admin({
      defaultRole: config.defaultRole,
      adminRoles: ['admin'],
      roles: buildRolePermissions({ auth: authConfig }),
    }),
  ]
}
