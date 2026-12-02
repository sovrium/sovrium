/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { assignableRoleNames, type AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import { candidateRolesOf } from './user-field-candidates-service'
import type { App } from '@/domain/models/app'

/**
 * A `user` field's `candidates.roles` names roles the app has: a built-in, an
 * admin-tier name, or one declared under `auth.roles`. A misspelt role would
 * name no account, so the field could hold no one and every write to it would
 * be refused; it is refused here instead, by `AppSchema`
 * (`validateAppDeclarations`), so `sovrium validate` and `sovrium start` say
 * the same sentence, naming the table, the field and the role.
 */
export const validateUserFieldCandidates = (
  app: AdminRoleResolvable & Pick<App, 'tables'>
): true | string => {
  const known = assignableRoleNames(app)
  const refusal = (app.tables ?? []).flatMap((table) =>
    table.fields.flatMap((field) => {
      const unknown = (candidateRolesOf(field) ?? []).find((role) => !known.has(role))
      return unknown === undefined
        ? []
        : [
            `Table "${table.name}", field "${field.name}": candidates.roles names the role "${unknown}", which this app does not have. Use one of: ${[...known].join(', ')}, or declare it under auth.roles.`,
          ]
    })
  )[0]
  return refusal ?? true
}
