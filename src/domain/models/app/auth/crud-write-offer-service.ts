/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a page offers its reader a write on a table's records: a `crud`
 * action, an update form, a form placed with `formRef`. Read off the table's
 * `permissions.create` / `update` / `delete`, by one ladder for the three.
 */

import {
  evaluatePermission,
  OPEN_WHEN_UNDECLARED,
  permits,
  toPermissionValue,
  type PermissionCaller,
  type PermissionPolicy,
} from './permission-evaluation'
import type { PermissionValue } from './permissions'
import type { SessionInfo } from './session-info'
import type { App } from '@/domain/models/app'

/**
 * The policy the ladder is evaluated under.
 *
 * `OPEN_WHEN_UNDECLARED` — a table that declares no grant for the write
 * restricts nobody (an anonymous visitor is offered the write on a table that
 * declares no grant).
 *
 * `admin-outranks-role-list` — the records API grants an admin the write
 * unconditionally (`hasCreatePermission`/`hasUpdatePermission` return early on
 * `isAdminRole`), so a gate WITHOUT the override hides a form from a caller the
 * API would serve — a dead end, not a security boundary.
 * The override deliberately stops at the role-list rung: it never manufactures
 * access an undeclared permission did not already grant.
 */
const CRUD_OFFER_POLICY: PermissionPolicy = {
  whenUndeclared: OPEN_WHEN_UNDECLARED,
  adminOverride: 'admin-outranks-role-list',
}

type CrudWrite = 'create' | 'update' | 'delete'

/**
 * Read one write grant off a table as a {@link PermissionValue}.
 *
 * An EMPTY role array is normalised to UNDECLARED so it keeps gating nobody.
 * Evaluated as a declared array it would match no caller and hide the form from
 * everyone, which no config author writing `create: []` can plausibly have meant.
 */
const declaredWriteGrant = (
  table: Readonly<{ permissions?: Readonly<Record<string, unknown>> }> | undefined,
  operation: CrudWrite
): PermissionValue | undefined => {
  const value = toPermissionValue(table?.permissions?.[operation])
  return Array.isArray(value) && value.length === 0 ? undefined : value
}

/**
 * The acting caller, or `undefined` for an anonymous visitor — the state that
 * decides `'authenticated'`.
 *
 * `groups` is forwarded so a `group:<name>` entry in an allowlist is honoured
 * here exactly as `matchesRoleList` honours it on the write path — except for
 * a `viewer` account, whom the write path judges on her own role alone (a
 * group opens a table to her read, never to her writes), so the form a write
 * would refuse is not offered.
 */
const offerCaller = (session: SessionInfo | undefined): PermissionCaller | undefined =>
  session === undefined
    ? undefined
    : {
        role: session.role,
        groups: session.role === 'viewer' ? [] : session.groups,
        // Stamped by the auth context from `isAdminEquivalent`: the app's top
        // role outranks a role list exactly as the built-in `admin` does.
        adminEquivalent: session.isUnrestricted === true,
      }

/**
 * Whether this caller is offered `operation` on the records of `tableName`.
 *
 * The declared value is the three-rung permission ladder
 * (`'all'` / `'authenticated'` / role array), NOT a role list: the two string
 * rungs are rungs, never role names, so no role comparison of any kind may be
 * performed against them.
 */
export const isCrudWriteOffered = (
  operation: CrudWrite,
  tableName: string | undefined,
  tables: App['tables'],
  session: SessionInfo | undefined
): boolean => {
  const table = tables?.find((candidate) => candidate.name === tableName)
  return permits(
    evaluatePermission(
      declaredWriteGrant(table, operation),
      offerCaller(session),
      CRUD_OFFER_POLICY
    )
  )
}
