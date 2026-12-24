/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isSystemReadFailed } from '@/domain/errors/system-read-failed-error'
import { figureOfAggregateAnswer } from '@/domain/models/app/pages/components/component-types/data/kpi/kpi-figure-service'
import {
  planGridRead,
  planKpiRead,
  type PlannedGridInputs,
  type PlannedKpiInputs,
} from '@/domain/models/app/pages/data-plan/planned-reads-service'
import {
  resolveKpiAggregateRead,
  resolveKpiSparklineRead,
} from '@/presentation/render/props/resolve-chart-field-context'
import { componentField, tableBindingOf } from './component-rewrite'
import { readsAsServer, withDrawnFigure, withDrawnGridPage } from './drawn-island-content'
import { labelledPageRows } from './record-display-labels'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * What the server draws of a KPI, a grid, a chart and a board bound to a table:
 * only what the page data plan's first read for its island answers, read in the
 * same request through the same in-process GET, so the database answers the
 * drawing and the data block with one statement.
 *
 * - A KPI draws its figure from its one aggregate. The server never reads a
 *   table's records to draw a figure: one whose aggregate is not planned, not
 *   made (its reader's budget did not admit it) or not answered, is drawn as
 *   its loading skeleton and its island reads.
 * - A grid draws its first page from its planned records read, with the fields
 *   it draws; one whose read was not made, or which the page stopped waiting
 *   for (`page-read-wait.ts`), is drawn in its loading state. One
 *   the plan does not answer from the server (a feed, a grouping, a view
 *   switcher) keeps the server's own read.
 * - A chart and a board draw nothing on the server: no read is made for them.
 */

type Kpi = Extract<Component, { readonly type: 'kpi' }>

/** Who reads, and through which in-process reader. */
interface PlannedReader {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
}

type Row = Readonly<Record<string, unknown>>

/** The table a component is bound to, as the app declares it. */
const tableOf = (app: App, tableName: string) =>
  app.tables?.find((candidate) => candidate.name === tableName)

/** A KPI with its figure drawn from its planned aggregate, or as it was (its skeleton). */
async function withPlannedFigure(
  component: Component,
  tableName: string,
  { app, db }: PlannedReader
): Promise<Component> {
  const table = tableOf(app, tableName)
  if (table === undefined || db.fetchSystemAnswer === undefined) return component
  const kpi = component as Kpi
  const tables = app.tables ?? []
  const read = planKpiRead({
    ...(kpi as PlannedKpiInputs),
    aggregateRead: resolveKpiAggregateRead(tables, table, kpi),
    sparklineRead: resolveKpiSparklineRead(tables, table, kpi),
  })
  // A read the budget did not admit is not made: the figure stays its loading skeleton.
  if (read === undefined || db.plannedReadMade?.(read.key) === false) return component
  const metric = figureOfAggregateAnswer(
    await db.fetchSystemAnswer(read.key),
    kpi.kpiAggregate ?? { function: 'count' }
  )
  return metric === undefined ? component : withDrawnFigure(component, metric)
}

/** Whether a grid opens a view switcher: its first page is then read through the view it opens on. */
const switchesViews = (component: Component, app: App, tableName: string): boolean =>
  componentField(component, 'viewSwitcher') !== false &&
  (tableOf(app, tableName)?.views ?? []).length > 0

/**
 * A grid with its first page drawn from its planned read; the grid as it was
 * when it opens a view switcher (not drawn); `undefined` when the plan does
 * not answer its first page (a feed), so the server reads it itself.
 */
async function withPlannedGrid(
  component: Component,
  tableName: string,
  reader: PlannedReader
): Promise<Component | undefined> {
  if (switchesViews(component, reader.app, tableName)) return component
  const read = planGridRead({
    dataSource: tableBindingOf(component),
    pagination: componentField(component, 'pagination'),
    summary: componentField(component, 'summary'),
    columns: componentField(component, 'columns'),
  } as PlannedGridInputs)
  const fetchPage = reader.db.fetchSystemPage
  if (read === undefined || fetchPage === undefined) return undefined
  // A read the budget did not admit is not made: the grid is drawn in its loading state.
  if (reader.db.plannedReadMade?.(read.key) === false) return component
  const page = await fetchPage(read.key, 'records').catch((error: unknown) =>
    // A read the page stopped waiting for still runs: the grid reads it after load.
    isSystemReadFailed(error) && error.stillReading ? undefined : { rows: [], total: 0 }
  )
  if (page === undefined) return component
  const rows = page.rows.map((record) => ({ id: record['id'], ...(record['fields'] as Row) }))
  const labelled = await labelledPageRows(rows, { ...reader, tableName })
  return withDrawnGridPage(component, labelled, page.total)
}

/**
 * The component as the server draws it from its planned first read, or
 * `undefined` when the server reads its rows itself (any other component, or
 * a grid the plan does not answer).
 */
export async function withPlannedFirstAnswer(
  component: Component,
  tableName: string,
  reader: PlannedReader
): Promise<Component | undefined> {
  if (!readsAsServer(component)) return undefined
  if (component.type === 'kpi') return withPlannedFigure(component, tableName, reader)
  if (component.type === 'chart' || component.type === 'kanban') return component
  if (component.type === 'table') return withPlannedGrid(component, tableName, reader)
  return undefined
}
