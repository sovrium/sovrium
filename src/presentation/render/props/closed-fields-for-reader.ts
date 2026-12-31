/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fields of a table a page never names to its reader: those the table API
 * answers her nothing of, neither their value nor their name.
 *
 * A write-only field gives nobody its value, but the records API names it to a
 * reader whose field rules open it (its `_writeOnly` flag, an edit form's
 * set-or-replace control), so it is not one of them.
 */

import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import {
  isFieldReadableByCaller,
  isFieldReadableUnderFieldRules,
} from '@/domain/models/app/tables/field-read-filter-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { writeOnlyFieldNames } from '@/domain/models/app/tables/write-only-field-service'
import { readableFieldsOf } from './caller-table-inputs'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Tables } from '@/domain/models/app/tables'
import type { CallerReader } from '@/domain/models/app/tables/caller-record-gate-service'

type Table = Tables[number]

/** Of which app, and for whom: nobody is named for a visitor who is not signed in. */
interface AskedBy {
  readonly app: App
  readonly reader: CallerReader | undefined
}

/** {@link AskedBy}, through which of the table's views when it is read through one. */
interface AskedThrough extends AskedBy {
  readonly view?: string | undefined
}

/** The write-only fields of `table` the records API names to `reader`. */
export const writeOnlyNamedTo = (table: Table, { app, reader }: AskedBy): ReadonlySet<string> =>
  new Set(
    reader === undefined
      ? []
      : writeOnlyFieldNames(app, table.name).filter((name) =>
          isFieldReadableUnderFieldRules(app, table.name, reader, name)
        )
  )

/** The write-only fields a table's answer names her: through a view alone, those the view lists. */
function namedByAnswer(
  table: Table,
  { permissionMap, viewFields }: CallerTableView,
  { app, reader, view }: AskedThrough
): ReadonlySet<string> {
  if (permissionMap === undefined && viewFields === undefined) return new Set()
  const named = writeOnlyNamedTo(table, { app, reader })
  const listed =
    viewFields === undefined ? [] : (findViewByKey(table.views, view ?? '')?.fields ?? [])
  return listed.length === 0 ? named : new Set([...named].filter((name) => listed.includes(name)))
}

/**
 * The fields a table's answer serves her: those of a view that alone admits
 * her, else those her permission map lists. A reader answered neither (one
 * holding a part of the rows, or the table's password) is judged by the field
 * rules her rows are read under.
 */
function servedFields(
  table: Table,
  callerTable: CallerTableView,
  { app, reader }: AskedBy
): readonly string[] {
  if (callerTable.viewFields !== undefined) return [...callerTable.viewFields]
  if (callerTable.permissionMap !== undefined) return [...readableFieldsOf(table, callerTable)]
  const caller = reader ?? { role: SIGNED_OUT_VISITOR_ROLE, groups: [] }
  return table.fields
    .map((field) => field.name)
    .filter((name) => isFieldReadableByCaller(app, table.name, caller, name))
}

/**
 * The declared fields of `table` closed to its reader. Someone the table
 * answers is judged by her permission map, so a field she may read is open even
 * where a view leaves it out; where a view alone admits her, the fields it
 * serves her decide (`viewFields`), and the write-only fields it lists.
 */
export function closedFieldsOf(
  table: Table,
  callerTable: CallerTableView,
  asked: AskedThrough
): ReadonlySet<string> {
  const open = new Set([
    ...servedFields(table, callerTable, asked),
    ...namedByAnswer(table, callerTable, asked),
  ])
  return new Set(table.fields.map((field) => field.name).filter((name) => !open.has(name)))
}
