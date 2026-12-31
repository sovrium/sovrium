/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one view gives one caller: the fields it serves her, its grouping, and
 * its definition (`GET /api/tables/:table/views/:view`).
 *
 * A caller the table refuses and the view lets in is served the fields the
 * view lists, each under its own field rule; a caller who reads the table, the
 * records route's own verdict (`tableReadAdmits`), is not held to that list.
 * The view's rows (`view-records-program.ts`), its groups and its definition
 * all ask {@link viewFieldsFor}, so they name the same fields.
 */

import { Effect } from 'effect'
import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import {
  findViewByKey,
  maskViewDefinition,
  viewFieldsServedTo,
  viewGroupByForReader,
} from '@/domain/models/app/tables/views/view-read-service'
import {
  asPermissionCaller,
  fieldsNamedTo,
  mapViewToResponse,
  tableReadAdmits,
  TableNotFoundError,
  viewReadAdmits,
  type TableCaller,
} from './table-operations'
import type { App } from '@/domain/models/app'

type AppTable = NonNullable<App['tables']>[number]
type AppView = NonNullable<AppTable['views']>[number]

/** The fields of `table` that `view` serves the caller, as a predicate over their names. */
const viewFieldsFor = (
  app: App,
  table: AppTable,
  view: AppView,
  caller: TableCaller
): ((field: string) => boolean) =>
  viewFieldsServedTo(app, table.name, view, {
    ...asPermissionCaller(caller),
    readsTable: tableReadAdmits(app, table, caller),
  })

/**
 * The view's grouping as the caller is served it: its own when the view serves
 * her the field of every level, none otherwise.
 */
export const viewGroupingFor = (
  app: App,
  table: AppTable,
  view: AppView,
  caller: TableCaller
): AppView['groupBy'] => viewGroupByForReader(view.groupBy, viewFieldsFor(app, table, view, caller))

export function getViewProgram(
  tableId: string,
  viewId: string,
  app: App,
  caller: TableCaller
): Effect.Effect<unknown, TableNotFoundError> {
  return Effect.gen(function* () {
    const table = findTableByIdOrName(app.tables, tableId)

    if (!table) {
      return yield* new TableNotFoundError({ message: 'Table not found' })
    }

    // By id OR name — the same lookup the records route and a page binding use.
    const view = findViewByKey(table.views, viewId)

    if (!view) return yield* new TableNotFoundError({ message: 'View not found' })

    // The definition endpoint enforces the same view grant the list and record
    // endpoints do — the view's own grant when it declares one, else its
    // table's read — since a view's `filters`, `fields` and `groupBy` describe
    // which rows and columns it was drawn around. The answer is "not found",
    // not "forbidden" (S1), matching what the records endpoint returns for this
    // same caller and view. With `auth`, a table password she typed on a page
    // opens records and no definition: it only counts below, among who reads the
    // table. With no `auth` it also opens the definition of a view asking for no
    // grant of its own, so a page reading one names what it draws.
    const asked = servesNoAuthVisitor(app)
      ? caller
      : { ...caller, unlockedReadPasswords: undefined }
    if (!viewReadAdmits(app, table, view, asked)) {
      return yield* new TableNotFoundError({ message: 'View not found' })
    }

    // The list's own mapping, so the two agree on the shape of a view. The
    // definition names only the fields the view serves its reader, and a value
    // read from another table only where that table's records give it to her.
    const isServed = viewFieldsFor(app, table, view, caller)
    const isNamed = fieldsNamedTo(app, table, caller)
    return mapViewToResponse(maskViewDefinition(view, (field) => isServed(field) && isNamed(field)))
  }).pipe(Effect.withSpan('tables.get-view-program'))
}
