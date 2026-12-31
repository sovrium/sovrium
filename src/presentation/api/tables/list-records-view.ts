/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { viewGrantAdmits } from '@/domain/models/app/tables/view-read-grant-service'
import {
  findViewByKey,
  viewFiltersForReader,
  viewReader,
  viewSortParam,
} from '@/domain/models/app/tables/views/view-read-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { requestDateClock } from './list-records-filter'
import { viewFilterStructure, type FilterStructure } from './row-level-read-helpers'
import type { TableCaller } from '@/application/use-cases/tables/table-operations'
import type { App, Table } from '@/domain/models/app'
import type { Context } from 'hono'

type ResolvedView = {
  readonly filter: FilterStructure
  readonly sort: string | undefined
}

type ResolveViewResult =
  | { readonly error: false; readonly view: ResolvedView | undefined }
  | { readonly error: true; readonly response: Response }

type ViewConfig = {
  readonly id: string | number
  readonly name: string
  readonly filters?: unknown
  readonly sorts?: readonly { readonly field: string; readonly direction: string }[]
  readonly permissions?: unknown
}

/**
 * Resolve a saved view (by id or name) from the table configuration.
 *
 * Returns `{ error: false, view: undefined }` with no ?view=, `{ error: false,
 * view: { filter, sort } }` for a found view, its conditions naming the reader
 * read as theirs, and `{ error: true, response }` with HTTP 404 for a view the
 * table lacks or the caller may not open — answered as one that does not exist.
 *
 * A view is opened here as on its own records route: its grant when it
 * declares one, else its table's read (already passed by the time this runs).
 * Its conditions then narrow the rows whatever fields they name — a condition
 * on a field hidden from the caller still applies, as it does there.
 */
export function resolveView(
  c: Context,
  input: Readonly<{ app: App; table: Table | undefined; caller: TableCaller }>
): ResolveViewResult {
  const { app, table, caller } = input
  const viewName = c.req.query('view')
  if (!viewName) return { error: false, view: undefined }

  const views = table?.views as readonly ViewConfig[] | undefined
  if (!views || views.length === 0) {
    return {
      error: true,
      response: notFound(c, `View '${viewName}' not found`),
    }
  }

  const foundView = findViewByKey(views, viewName)
  // The table's read gate has already admitted this caller.
  if (!foundView || !table || !viewGrantAdmits(foundView, caller, true)) {
    return {
      error: true,
      response: notFound(c, `View '${viewName}' not found`),
    }
  }
  const { session, userRole } = getTableContext(c)
  const reader = viewReader(session?.userId, userRole, caller.anonymous === true)
  const clock = requestDateClock(c)
  const filters = viewFiltersForReader(foundView.filters, reader, clock, table, app.tables)
  return {
    error: false,
    view: { filter: viewFilterStructure(filters), sort: viewSortParam(foundView.sorts) },
  }
}
