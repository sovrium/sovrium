/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which records of a table a caller's roles let her change or delete.
 *
 * Her account's own role and her groups count on every record. A role an
 * assignment gives her on a table listed in `auth.scopeTables` counts on the
 * records that assignment names, and on no other: she changes those under it,
 * and any other record as her account's own role lets her. On a table that is
 * not a scope table an assignment names no record, so the role it gives counts
 * on the whole table, inside the table's row rule.
 *
 * Creating names no stored record, so it is judged on the table alone.
 */

import {
  hasDeletePermissionForRoles,
  hasUpdatePermissionForRoles,
  type TableGateScope,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { isScopeTable, type RowGrants } from './row-read-admission-service'
import type { App, Table } from '@/domain/models/app'

/** A change or a delete of a record already stored. */
export type StoredRecordWrite = 'write' | 'delete'

/** The roles a caller holds, those of her account apart from those of her assignments. */
export interface WritingCaller {
  /** Her account role first, then a `group:<name>` entry per membership. */
  readonly accountRoles: readonly string[]
  /** Those, and every role an assignment gives her. */
  readonly effectiveRoles: readonly string[]
  readonly allTables: TableGateScope
}

/** Every record of the table, the ones an assignment names under a role that writes, or none. */
export type RecordWriteReach = 'every-record' | 'granted-records' | 'no-record'

const ADMITS = { write: hasUpdatePermissionForRoles, delete: hasDeletePermissionForRoles }

/** Which records of `table` the caller's roles let her write, judged on the schema alone. */
export const recordWriteReach = (
  table: Table,
  op: StoredRecordWrite,
  { accountRoles, effectiveRoles, allTables }: WritingCaller
): RecordWriteReach => {
  if (ADMITS[op](table, accountRoles, allTables)) return 'every-record'
  if (!ADMITS[op](table, effectiveRoles, allTables)) return 'no-record'
  return isScopeTable(allTables as Pick<App, 'auth'>, table.name)
    ? 'granted-records'
    : 'every-record'
}

/**
 * Whether a role an assignment gives her on the record `id` lets the caller
 * write it. The role is judged beside her account's own, which comes first.
 */
export const grantWritesRecord = (
  table: Table,
  op: StoredRecordWrite,
  { accountRoles, allTables }: Pick<WritingCaller, 'accountRoles' | 'allTables'>,
  { grants, id }: { readonly grants: RowGrants; readonly id: string }
): boolean =>
  (grants.get(id) ?? []).some((role) => ADMITS[op](table, [...accountRoles, role], allTables))
