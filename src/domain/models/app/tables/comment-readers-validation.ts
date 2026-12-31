/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time checks of `permissions.readComments`, run by `sovrium validate`
 * and the boot:
 *
 *  - it names nobody `permissions.read` does not admit: the comments on a
 *    record are read only by people who may read the record;
 *  - `permissions.comment` names nobody it does not admit: a person who may
 *    not read a thread does not write in it.
 *
 * Both are judged on the permissions a table resolves to, `inherit` followed,
 * and both are on a key no released config carries, so neither refuses a
 * config that started before. A table that names its comment readers but no
 * `comment` grant is not refused: the comment grant is bounded by the comment
 * readers wherever it is judged, so an omitted one admits only them.
 */

import {
  classifyPermissionRung,
  isAdminRole,
  toPermissionValue,
  type PermissionRung,
} from '@/domain/models/app/auth/permission-evaluation'
import {
  getEffectivePermissions,
  type TableGateScope,
} from '@/domain/models/app/auth/permission-inheritance-service'

interface CommentPermissions {
  readonly read?: unknown
  readonly readComments?: unknown
  readonly comment?: unknown
}

interface CommentedTable {
  readonly name: string
  readonly permissions?: unknown
}

interface CommentedApp {
  readonly tables?: ReadonlyArray<CommentedTable> | undefined
}

const RUNG_WIDTH: Readonly<Record<PermissionRung, number>> = {
  undeclared: -1,
  roles: 0,
  'any-session': 1,
  everyone: 2,
}

/** Who `inner` names that `outer` does not admit, or `undefined` when nobody (or either is undeclared). */
const namedBeyond = (outer: unknown, inner: unknown): string | undefined => {
  const outerValue = toPermissionValue(outer)
  const innerValue = toPermissionValue(inner)
  const outerRung = classifyPermissionRung(outerValue)
  const innerRung = classifyPermissionRung(innerValue)
  if (outerRung === 'undeclared' || innerRung === 'undeclared') return undefined
  if (RUNG_WIDTH[innerRung] > RUNG_WIDTH[outerRung]) return String(innerValue)
  if (innerRung !== 'roles' || outerRung !== 'roles') return undefined
  const admitted = new Set(outerValue as readonly string[])
  return (innerValue as readonly string[]).find((who) => !isAdminRole(who) && !admitted.has(who))
}

/** The refusal of one table's comment readers, or `undefined`. */
const commentReadersRefusal = (
  table: CommentedTable,
  tables: ReadonlyArray<CommentedTable>
): string | undefined => {
  const permissions = getEffectivePermissions(table, tables as TableGateScope) as
    CommentPermissions | undefined
  if (permissions?.readComments === undefined) return undefined
  const beyondRead = namedBeyond(permissions.read, permissions.readComments)
  if (beyondRead !== undefined) {
    return `Table '${table.name}' permissions.readComments names '${beyondRead}', which permissions.read does not admit`
  }
  const beyondReaders = namedBeyond(permissions.readComments, permissions.comment)
  return beyondReaders === undefined
    ? undefined
    : `Table '${table.name}' permissions.comment names '${beyondReaders}', which permissions.readComments does not admit`
}

/** The first refusal of the app's comment readers, or `undefined`. */
export const validateCommentReaders = (app: CommentedApp): string | undefined =>
  (app.tables ?? [])
    .map((table) => commentReadersRefusal(table, app.tables ?? []))
    .find((refusal) => refusal !== undefined)
