/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a database function called by one app role may read: the tables that
 * role reads in full, and in each the fields it reads. The function role's
 * context schema holds one view per such table selecting those fields, and
 * nothing else, so the database bounds what a body reads to what the records
 * list already gives that role.
 *
 * Decided by the records list's OWN judgement, for a caller holding the role
 * and no group, no personal grant and no unlocked password:
 *  (a) the table's read admits the role (`judgeTableReadGrant`, `inherit` and
 *      `override` resolved; a `group:` entry admits nobody here);
 *  (b) no `rowLevelPermissions` read rule binds the role (`readerRowRule`: an
 *      admin is bound by none, any other role by any declared read rule);
 *  then the fields the records list shows that role (`recordFieldsReadableBy`,
 *  which leaves out a write-only field and a value a related rule withholds),
 *  less a field a mask rule masks for it, plus the system columns it reads.
 *  A table whose rows live in another database has no view.
 */

import { judgeTableReadGrant } from '@/domain/models/app/auth/table-read-grant-service'
import { isFieldReadableByCaller, maskedFieldNamesFor } from './field-read-filter-service'
import { readerRowRule } from './reader-row-rule-service'
import { recordFieldsReadableBy } from './row-read-admission-service'
import type { App } from '@/domain/models/app'

/** The engine's own columns of a record, in the order a context view selects them. */
const SYSTEM_COLUMNS = [
  'id',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
  'deleted_at',
  'deleted_by',
] as const

/** One table a role reads in full: its name and the fields the context view selects. */
export interface TableReach {
  readonly table: string
  readonly fields: readonly string[]
}

type AppTable = NonNullable<App['tables']>[number]

/** Whether `role` reads every row of `table`: its read admits it and no row rule binds it. */
const readsEveryRow = (app: App, table: AppTable, role: string): boolean =>
  judgeTableReadGrant(table, { effectiveRoles: [role], signedOut: false }, app)._tag ===
    'Allowed' && readerRowRule(table, { userId: '', role }, app).kind === 'all'

/** The fields of `table` a context view selects for `role`, system columns first. */
const fieldsReadBy = (app: App, table: AppTable, role: string): readonly string[] => {
  const caller = { role, groups: [] }
  const masked = maskedFieldNamesFor(app, table.name, [caller])
  const system = SYSTEM_COLUMNS.filter((column) =>
    isFieldReadableByCaller(app, table.name, caller, column)
  )
  const declared = recordFieldsReadableBy(app, table.name, { ...caller, signedOut: false }).filter(
    (field) => !masked.has(field)
  )
  return [...system, ...declared]
}

/**
 * Per table `role` reads in full, the fields its context view selects, in
 * the order the app declares the tables. A table missing from the answer
 * gets no view: a function reading it finds no such relation.
 */
export const functionReachFor = (app: App, role: string): readonly TableReach[] =>
  (app.tables ?? [])
    .filter((table) => table.source === undefined && readsEveryRow(app, table, role))
    .map((table) => ({ table: table.name, fields: fieldsReadBy(app, table, role) }))
