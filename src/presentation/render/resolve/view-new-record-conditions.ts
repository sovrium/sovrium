/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the view a grid is configured with says of a record created in it: the
 * conditions every row of the view meets, each value read for this reader as
 * the view's own rows are (`viewFiltersForReader`), and the fields she may
 * both read and write by her own permissions on the table. A view may be
 * drawn by a grant wider than the table's, so a condition on any other field
 * is left out here, before anything reaches the page.
 *
 * A grid whose every field its visitor reads carries no permission map
 * (`isAnsweredWhole`); hers is asked for here.
 */

import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { conditionsOfEveryRow } from '@/domain/models/app/tables/new-record-values-service'
import {
  viewFiltersForReader,
  viewReader,
} from '@/domain/models/app/tables/views/view-read-service'
import { renderDateClock } from '@/presentation/render/page/render-clock'
import { callerTableOf } from '@/presentation/render/props/caller-table-inputs'
import {
  VIEW_NEW_RECORD_KEY,
  type ViewNewRecord,
} from '@/presentation/render/props/new-record-value-meta'
import { resolveBoundView } from '@/presentation/render/props/view-binding-inputs'
import { rewriteComponent, tableBindingOf } from './component-rewrite'
import type { DataSourceDb } from './data-source-contracts'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

/** Who the view's filters are read for: nobody, for a visitor with no account. */
const viewReaderOf = (session: SessionInfo | undefined) =>
  session === undefined
    ? undefined
    : viewReader(session.userId, session.role, isGuestSession(session.userId))

/** The fields a reader may both read and write; none on a table that refuses her. */
const fieldsReadAndWritten = ({ permissionMap }: CallerTableView): readonly string[] =>
  permissionMap?.table.read === true
    ? Object.entries(permissionMap.fields)
        .filter(([, access]) => access.read && access.write)
        .map(([name]) => name)
    : []

/** The grid carrying what its configured view says of a new record; itself when it reads through none. */
export async function withViewNewRecordConditions(
  grid: Component,
  ctx: {
    readonly app: App
    readonly session: SessionInfo | undefined
    readonly db: Pick<DataSourceDb, 'readTableAsCaller'>
  }
): Promise<Component> {
  const { app, session } = ctx
  const table = app.tables?.find((candidate) => candidate.name === tableBindingOf(grid)?.table)
  const view = table === undefined ? undefined : resolveBoundView(grid, table)
  if (table === undefined || view === undefined) return grid
  const callerTable =
    callerTableOf(grid) ?? (await ctx.db.readTableAsCaller?.(app, table.name, session))
  if (callerTable === undefined) return grid
  const filters = viewFiltersForReader(
    view.filters,
    viewReaderOf(session),
    renderDateClock(),
    { fields: table.fields },
    app.tables
  )
  const fields = fieldsReadAndWritten(callerTable)
  const said: ViewNewRecord = {
    view: String(view.id),
    fields,
    conditions: conditionsOfEveryRow(filters).filter((condition) =>
      fields.includes(condition.field)
    ),
  }
  return rewriteComponent(grid, { props: { ...(grid.props ?? {}), [VIEW_NEW_RECORD_KEY]: said } })
}
