/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isRunsEndpoint, localizeRun } from '@/domain/models/app/pages/automation-run-status'
import { planSystemPageRead } from '@/domain/models/app/pages/data-plan/system-read-service'
import { flattenRecordFields } from '@/domain/models/app/pages/record-envelope'
import { formatRecordValue, storedValueText } from '@/presentation/render/props/record-value-format'
import { withChannelOpening } from './channel-opening'
import { componentField, keyOf, rewriteComponent } from './component-rewrite'
import { withDrawnGridPage, type CellText } from './drawn-island-content'
import type { DataSourceDb } from './data-source-contracts'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { ColumnFormat } from '@/domain/models/app/pages/components/component-types/data/table/columns'
import type { PlannedSystemPageInputs } from '@/domain/models/app/pages/data-plan/system-read-service'

/**
 * The first page of a grid over a system endpoint, drawn with the page: its
 * rows as text and the endpoint's own total, from the very read the page data
 * plan answers its island with (`planSystemPageRead`), made in process as the
 * page's reader. The request asks the endpoint once, for the drawing and the
 * data block alike.
 *
 * A grid the plan does not answer, one whose read was not made (its reader's
 * budget did not admit it) or did not answer in time, is drawn in its loading
 * state, and its island reads after load. A read refused or failed is said by
 * the grid itself, never by a row drawn here.
 */

type Row = Readonly<Record<string, unknown>>

/** Through which in-process reader, in which language. */
interface SystemGridReader {
  readonly db: DataSourceDb
  readonly locale: string | undefined
  /** Resolves a component's `$t:` words in the page's language, when the app has a dictionary. */
  readonly localize: ((component: Component) => Component) | undefined
}

/** How a grid's columns print a system row: a value's own label, its column's format, else as stored. */
const cellTextOf = (columns: unknown, locale: string): CellText => {
  const byField = new Map(
    (Array.isArray(columns) ? columns : []).map((column) => [keyOf(column, 'field'), column])
  )
  return (row, field) => {
    const value = row[field]
    const label = keyOf(keyOf(byField.get(field), 'valueLabels'), String(value))
    if (typeof label === 'string') return label
    if (value === undefined || value === null) return ''
    const format = keyOf(byField.get(field), 'format') as ColumnFormat | undefined
    const reading = { table: undefined, fieldName: undefined, format, locale }
    return (
      formatRecordValue(value, reading) ?? (isRecord(value) ? '' : storedValueText(value, locale))
    )
  }
}

/** An endpoint's answer as its grid's first rows: each under its canonical `id`, a run's status in words. */
const rowsIn = (answer: Row, system: Row, named: boolean): readonly Row[] => {
  const rows = answer[typeof system['rowsKey'] === 'string' ? system['rowsKey'] : 'items']
  const idKey = typeof system['idKey'] === 'string' ? system['idKey'] : 'id'
  const inWords = named && isRunsEndpoint(String(system['endpoint']))
  return (Array.isArray(rows) ? rows : []).filter(isRecord).map((row) => {
    const flat = flattenRecordFields(row)
    const identified = { ...flat, id: flat[idKey] }
    return inWords ? localizeRun(identified) : identified
  })
}

/** What the endpoint answered of a grid's planned first page; `undefined` when it was not read. */
const firstPageOf = async (component: Component, db: DataSourceDb): Promise<Row | undefined> => {
  const dataSource = withChannelOpening(componentField(component, 'dataSource'), component.props)
  if (keyOf(dataSource, 'readModel') !== undefined) return undefined
  const read = planSystemPageRead({
    dataSource,
    pagination: componentField(component, 'pagination'),
    summary: componentField(component, 'summary'),
    groupBy: componentField(component, 'groupBy' as never),
  } as PlannedSystemPageInputs)
  if (read === undefined || db.plannedReadMade?.(read.key) === false) return undefined
  const answer = await db.fetchSystemAnswer?.(read.key)
  return isRecord(answer) ? answer : undefined
}

/** One grid with its first page drawn, or as it was. */
const withSystemPage = async (
  component: Component,
  { db, locale, localize }: SystemGridReader
): Promise<Component> => {
  const system = keyOf(componentField(component, 'dataSource'), 'system')
  if (!isRecord(system)) return component
  const answer = await firstPageOf(component, db)
  if (answer === undefined) return component
  const rows = rowsIn(answer, system, component.props?.['id'] !== undefined)
  const total = typeof system['totalKey'] === 'string' ? answer[system['totalKey']] : undefined
  const { columns } = (localize?.(component) ?? component) as { readonly columns?: unknown }
  return withDrawnGridPage(
    component,
    rows,
    typeof total === 'number' ? total : rows.length,
    cellTextOf(columns, locale ?? 'en-US')
  )
}

/** A node of the page, its grids over a system endpoint drawn; what holds none comes back as it is. */
const drawnNode = async (component: Component, reader: SystemGridReader): Promise<Component> => {
  if (component.type === 'table') return withSystemPage(component, reader)
  const { children } = component
  if (children === undefined || children.length === 0) return component
  const drawn = await Promise.all(
    children.map((child) =>
      typeof child === 'string' ? child : drawnNode(child as Component, reader)
    )
  )
  return drawn.every((child, index) => child === children[index])
    ? component
    : rewriteComponent(component, { children: drawn })
}

/** `page` with the first page of each of its grids over a system endpoint drawn. */
export async function drawSystemGridPages(page: Page, reader: SystemGridReader): Promise<Page> {
  if (reader.db.fetchSystemAnswer === undefined) return page
  const components = await Promise.all(
    (page.components ?? []).map((component) => drawnNode(component as Component, reader))
  )
  return { ...page, components: components as Page['components'] }
}
