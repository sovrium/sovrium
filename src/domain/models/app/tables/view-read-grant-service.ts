/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read grant of a view: who its records route answers. Asked by every road
 * that serves a view's rows, by the page that draws a component bound to one,
 * and by a press of a button on that page.
 */

import {
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  permits,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import { isQueryView } from '@/domain/models/app/tables/views/view-read-service'

/** The caller a view's grant is asked about; `anonymous` marks the visitor with no session. */
export interface ViewGrantCaller {
  readonly role: string
  readonly groups: readonly string[]
  readonly anonymous?: boolean
  /** The app's top role, or the built-in `admin`; absent reads as the built-in `admin` only. */
  readonly adminEquivalent?: boolean
}

/** The caller in the shape the permission predicates read. */
const asPermissionCaller = ({ role, groups, adminEquivalent }: ViewGrantCaller) => ({
  role,
  groups,
  ...(adminEquivalent === undefined ? {} : { adminEquivalent }),
})

/**
 * Whether a view admits the caller, given whether its table's records do
 * (`tableAdmits`).
 *
 * A view that declares a `permissions` block is judged on that block INSTEAD
 * of its table's read — which is what lets a view open a table to roles the
 * table refuses. `ViewPermissions` is a union: `{ public: boolean }` is
 * answered on its own terms (only `true` opens, visitors included), and any
 * other block is the ordinary ladder — `'all'`, `'authenticated'`, or a list of
 * roles and `group:<name>` entries — evaluated with `DENY_WHEN_UNDECLARED` (a
 * block declaring no `read` admits nobody) and `admin-outranks-role-list` (an
 * admin satisfies a list, as on the table gate). A visitor with no session is
 * not a signed-in caller, so `'authenticated'` does not admit them.
 *
 * A view that declares NO block has nothing of its own to say: it inherits its
 * table's read: `tableAdmits`. What any view serves still passes the
 * reader's field grants and the table's row-level rule; this decides only
 * whether the view answers at all. A view written as a query admits nobody.
 */
export const viewGrantAdmits = (
  view: { readonly permissions?: unknown; readonly query?: unknown },
  caller: ViewGrantCaller,
  tableAdmits: boolean
): boolean => {
  if (isQueryView(view)) return false
  const { permissions } = view
  if (permissions === undefined || permissions === null) return tableAdmits
  if (typeof permissions === 'object' && 'public' in permissions) {
    const publicPermissions = permissions as { readonly public: boolean }
    return publicPermissions.public === true
  }
  return permits(
    evaluatePermission(
      toPermissionValue((permissions as { readonly read?: unknown }).read),
      caller.anonymous === true ? undefined : asPermissionCaller(caller),
      { whenUndeclared: DENY_WHEN_UNDECLARED, adminOverride: 'admin-outranks-role-list' }
    )
  )
}
