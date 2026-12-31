/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A row rule exempting a role the app does not declare is refused before the
 * app starts: such an entry exempts nobody, so a typo would leave the editors
 * narrowed with no word said. The schema refuses an empty list, `all` and
 * `authenticated`; this check reads the app's roles.
 */

import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles/role'
import type { RowLevelPermissions } from './permissions'

interface ExemptRolesCheckedApp {
  readonly auth?: { readonly roles?: ReadonlyArray<{ readonly name: string }> } | undefined
  readonly tables?:
    | ReadonlyArray<{
        readonly name: string
        readonly rowLevelPermissions?: RowLevelPermissions | undefined
      }>
    | undefined
}

const OPERATIONS = ['read', 'write', 'create', 'delete'] as const

/** The first exempt role naming an undeclared role, as a refusal, or `undefined`. */
export const validateRowRuleExemptRoles = (app: ExemptRolesCheckedApp): string | undefined => {
  const declared = new Set<string>([
    ...BUILT_IN_ROLES,
    ...(app.auth?.roles ?? []).map((role) => role.name),
  ])
  const label = [...declared].join(', ')
  return (app.tables ?? [])
    .flatMap((table) =>
      OPERATIONS.flatMap((operation) =>
        (table.rowLevelPermissions?.[operation]?.exemptRoles ?? [])
          .filter((role) => !declared.has(role))
          .map(
            (role) =>
              `Table "${table.name}": rowLevelPermissions.${operation}.exemptRoles names "${role}", a role the app does not declare (declared: ${label}) — an undeclared role exempts nobody.`
          )
      )
    )
    .find((message) => message !== undefined)
}
