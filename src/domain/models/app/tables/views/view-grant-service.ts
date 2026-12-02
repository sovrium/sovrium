/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import {
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  permits,
  SIGNED_OUT_VISITOR_ROLE,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { judgeTableReadGrant } from '@/domain/models/app/auth/table-read-grant-service'
import { effectiveRolesOnTable } from '@/domain/models/app/tables/caller-record-gate-service'
import { isQueryView } from './view-read-service'
import type { App } from '@/domain/models/app'

/**
 * Which of a table's views a page's reader may open, judged as the view
 * records route judges her: a view written as a query admits nobody; a view
 * with no `permissions` inherits its table's read; `public: true` opens it to
 * everyone, visitors included; any other block is evaluated with an admin
 * outranking a role list. In an app with sign-in a visitor who is not signed
 * in is asked for a session by every view but a public one.
 *
 * Used where a page names a view's fields before any read is made (the fields
 * a grid with a view switcher asks for): a view she may not open contributes
 * nothing, so its fields are never named in her page. The judgement never
 * admits more than the route: what it does not know (a table password she
 * unlocked) is counted as not held.
 */

type Table = NonNullable<App['tables']>[number]

/** A page's reader: her role, groups and assignment roles, or a visitor (`undefined`). */
export interface ViewGrantReader {
  readonly role: string
  readonly groups: readonly string[]
  readonly accessRoles?: readonly string[]
}

/** Whether `reader` (a visitor when `undefined`) may read `table`'s records. */
export const tableOpensForReader = (
  app: App,
  table: Table,
  reader: ViewGrantReader | undefined
): boolean => {
  const caller = reader ?? { role: SIGNED_OUT_VISITOR_ROLE, groups: [] }
  const effectiveRoles = effectiveRolesOnTable(table, caller)
  return (
    judgeTableReadGrant(table, { effectiveRoles, signedOut: reader === undefined }, app)._tag ===
    'Allowed'
  )
}

/** Whether `view` of `table` admits `reader` (a visitor when `undefined`). */
export function viewOpensForReader(
  app: App,
  table: Table,
  view: { readonly permissions?: unknown; readonly query?: unknown },
  reader: ViewGrantReader | undefined
): boolean {
  if (isQueryView(view)) return false
  const { permissions } = view
  if (typeof permissions === 'object' && permissions !== null && 'public' in permissions)
    return (permissions as { readonly public?: unknown }).public === true
  // In an app with sign-in, every view but a public one asks a visitor for a session.
  if (reader === undefined && !servesNoAuthVisitor(app)) return false
  if (permissions === undefined || permissions === null)
    return tableOpensForReader(app, table, reader)
  const asked =
    reader === undefined
      ? undefined
      : {
          role: reader.role,
          groups: reader.groups,
          adminEquivalent: isAdminEquivalent(reader.role, app),
        }
  return permits(
    evaluatePermission(
      toPermissionValue((permissions as { readonly read?: unknown }).read),
      asked,
      {
        whenUndeclared: DENY_WHEN_UNDECLARED,
        adminOverride: 'admin-outranks-role-list',
      }
    )
  )
}
