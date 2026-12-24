/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { BUILT_IN_ROLE_LEVELS, isAdminEquivalent, type AdminRoleResolvable } from './roles/role'

/** One warning about `auth.defaultRole`. */
export interface DefaultRoleWarning {
  readonly path: string
  readonly message: string
}

type DeclaredRole = NonNullable<NonNullable<AdminRoleResolvable['auth']>['roles']>[number]

/** The roles `auth.roles` declares, as far as a name and a level go; malformed entries are skipped. */
const declaredRoles = (roles: unknown): readonly DeclaredRole[] =>
  (Array.isArray(roles) ? roles : []).flatMap((role: unknown) =>
    isRecord(role) && typeof role['name'] === 'string'
      ? [
          {
            name: role['name'],
            ...(typeof role['level'] === 'number' && { level: role['level'] }),
          },
        ]
      : []
  )

/**
 * Does `roleName` administer the app? The built-in `admin`, the app's top role
 * when it reaches the admin's level, or any declared role at least as high as
 * the built-in `admin`.
 */
const administers = (roleName: string, roles: readonly DeclaredRole[]): boolean => {
  if (isAdminEquivalent(roleName, { auth: { roles } })) return true
  const level = roles.find((role) => role.name === roleName)?.level
  return level !== undefined && level >= (BUILT_IN_ROLE_LEVELS['admin'] ?? 80)
}

/**
 * Warn when `auth.defaultRole` names a role that administers the app: every
 * account that signs up would then administer it. Still accepted in this
 * release, refused from 0.52.0. Read off the RAW config, so `sovrium validate`
 * and the boot print the same line.
 */
export const collectDefaultRoleWarnings = (config: unknown): readonly DefaultRoleWarning[] => {
  const auth = isRecord(config) ? config['auth'] : undefined
  if (!isRecord(auth) || typeof auth['defaultRole'] !== 'string') return []
  const role = auth['defaultRole']
  if (!administers(role, declaredRoles(auth['roles']))) return []
  return [
    {
      path: 'auth.defaultRole',
      message: `auth.defaultRole is "${role}", a role that administers the app: every new account would administer the app. It still starts; from 0.52.0 it is refused. Give new accounts a role such as "member".`,
    },
  ]
}
