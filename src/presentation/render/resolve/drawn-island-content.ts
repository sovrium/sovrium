/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a data island's FIRST read would answer its reader, drawn on the server.
 *
 * A KPI, a grid or a list mounts its island lazily: one far below the first
 * screen waits until the reader comes near it (`island-mount-timing.ts`). With
 * only a skeleton in the page meanwhile, the browser's find could not reach its
 * values and a print started at once showed it empty. So the server reads, for
 * the visitor, what the island would show first, and stamps it here for the
 * renderer to draw as readable markup: from the very read the page data plan
 * answers the island with when it plans one (`planned-first-answer.ts`,
 * `list-first-page.ts`), else through the records gate every server-drawn list
 * answers (`readRowsForCaller`). A KPI's figure only ever comes from its
 * planned aggregate, never from rows.
 *
 * Only a binding the island would read exactly as the server does is drawn: a
 * declared table, read directly, and, for a list, one of its views, read
 * through the view's own records route as the reader. A grid's numbered page of
 * a system endpoint is drawn too, by its own pass (`system-grid-first-page.ts`).
 * A KPI or a grid bound to a view, any other read of a system endpoint and a
 * table a filter control narrows are read in the browser alone; their host draws
 * its skeleton and its island mounts at once.
 *
 * What reaches the island is SHAPED, never a raw row: the record's id and the
 * plain values of the fields the component prints, as the records API answers
 * this reader. Anything richer arrives with the island's own read.
 */

import {
  scopedTokensIn,
  substituteRecordVars,
  withRecordText,
} from '@/domain/models/app/pages/substitute-record-vars'
import { isListIslandMode } from '@/presentation/render/registry/list-island-mode'
import { componentField, keyOf, rewriteComponent, tableBindingOf } from './component-rewrite'
import { arrangedColumnsOf, reordersKeptPage } from './kept-view-state-pass'
import { listFirstPage, readsReadModel, type ListReader } from './list-first-page'
import { labelledPageRows } from './record-display-labels'
import type { Component } from '@/domain/models/app/pages/components'
import type { DrawnGridPage } from '@/presentation/design/drawn-grid'

/** The prop a drawn island carries its first answer under, from the resolver to the renderer. */
export const DRAWN_CONTENT_KEY = '_drawn'

/** The rows a grid draws on its first page when its author declared no page size. */
const GRID_FIRST_PAGE = 25

type Row = Readonly<Record<string, unknown>>

/** A drawn grid's or list's first page: its records, shaped, and the text each prints. */
export interface DrawnRows {
  readonly records: readonly Row[]
  readonly total: number
  readonly at?: number // when read, on a list page its island takes as its first read
  /** Per record, the text of each printed field (a grid) or of the item's slots (a list). */
  readonly text: readonly (readonly string[])[]
}

/** A drawn KPI: its figure, `null` for no figure (a percentile over no values). */
export interface DrawnFigure {
  readonly metric: number | null
}

/** Whether the island reads its binding exactly as the server can: a declared table, directly. */
export function readsAsServer(component: Component): boolean {
  const binding = tableBindingOf(component)
  return (
    binding !== undefined &&
    typeof binding.table === 'string' &&
    binding.view === undefined &&
    keyOf(binding, 'system') === undefined &&
    keyOf(binding, 'bindTo') === undefined &&
    keyOf(binding, 'sharedFilter') === undefined
  )
}

/** A value the records API would print as it is: text, a number, a boolean or nothing. */
const isPlainValue = (value: unknown): boolean =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value)

/** A record reduced to its id and the plain values of `fields`. */
const shapedRecord = (row: Row, fields: readonly string[]): Row =>
  Object.fromEntries(
    ['id', ...fields].flatMap((field) =>
      isPlainValue(row[field]) ? [[field, row[field]] as const] : []
    )
  )

/** The text `template` prints for `row`, every `$record.` token filled. */
const printed = (template: string, row: Row): string =>
  substituteRecordVars(template, withRecordText(row))

/** A grid column the server draws: its field, and the heading it prints. */
export interface DrawnColumn {
  readonly field: string
  readonly label: string
}

/** The columns a grid shows, in order: each declared column naming a field, unless hidden. */
export const drawnColumnsOf = (columns: unknown): readonly DrawnColumn[] =>
  (Array.isArray(columns) ? columns : []).flatMap((column) => {
    const field = keyOf(column, 'field')
    const label = keyOf(column, 'label')
    const visible = keyOf(column, 'visible')
    if (typeof field !== 'string' || visible === false || visible === 'hidden') return []
    return [{ field, label: typeof label === 'string' ? label : field }]
  })

/** The fields a grid prints: each shown column's `field`, in order. */
const gridFieldsOf = (component: Component): readonly string[] =>
  drawnColumnsOf(arrangedColumnsOf(component.props, componentField(component, 'columns'))).map(
    (column) => column.field
  )

/** How many rows a grid's first page holds: its page size, never past its `limit`. */
const gridFirstPage = (component: Component): number => {
  const pageSize = keyOf(componentField(component, 'pagination'), 'pageSize')
  const bindingSize = keyOf(tableBindingOf(component)?.pagination, 'pageSize')
  const size =
    typeof pageSize === 'number'
      ? pageSize
      : typeof bindingSize === 'number'
        ? bindingSize
        : GRID_FIRST_PAGE
  const limit = tableBindingOf(component)?.limit
  return limit === undefined ? size : Math.min(limit, size)
}

/**
 * Whether a grid's author made it a place to edit rows: it declares `autoSave`,
 * or a column declared `editable: true`.
 *
 * Such a grid is never drawn. A save declares the version of the row it was
 * written against, read from the island's own read; a drawn row carries no
 * version, and the version its reader saw on the served page would not be the
 * one a later read hands the save. Its island mounts at once and reads.
 */
function editsInPlace(component: Component): boolean {
  if (componentField(component, 'autoSave') !== undefined) return true
  const columns = componentField(component, 'columns')
  return Array.isArray(columns) && columns.some((column) => keyOf(column, 'editable') === true)
}

/** The text one cell of a drawn grid prints: `field` of `row`. */
export type CellText = (row: Row, field: string) => string

/** A record's field as `$record.` prints it. */
const recordText: CellText = (row, field) => printed(`$record.${field}`, row)

/** A grid's first page: its reader's columns of its first rows; none when her sort reorders them. */
function drawnGrid(
  component: Component,
  rows: readonly Row[],
  text: CellText = recordText
): DrawnRows | undefined {
  const fields = gridFieldsOf(component)
  const unread = fields.length === 0 || rows.length === 0 || editsInPlace(component)
  if (unread || reordersKeptPage(component.props, gridFirstPage(component))) return undefined
  const page = rows.slice(0, gridFirstPage(component))
  const limit = tableBindingOf(component)?.limit
  return {
    records: page.map((row) => shapedRecord(row, fields)),
    total: limit === undefined ? rows.length : Math.min(rows.length, limit),
    text: page.map((row) => fields.map((field) => text(row, field))),
  }
}

/**
 * The first page drawn for a grid's reader, from its renderer's props — unless
 * the grid opens on something that page does not show: a view picked from its
 * switcher, or groups.
 */
export function drawnGridOf(
  elementProps: Readonly<Record<string, unknown>>
): DrawnRows | undefined {
  if (elementProps['viewSwitcher'] !== undefined || elementProps['groupBy'] !== undefined) {
    return undefined
  }
  return elementProps[DRAWN_CONTENT_KEY] as DrawnRows | undefined
}

/** A drawn grid's page as its placeholder prints it: its column headings and each row's text. */
export const drawnGridPageOf = (drawn: DrawnRows, columns: unknown): DrawnGridPage => ({
  headings: drawnColumnsOf(columns).map((column) => column.label),
  rows: drawn.text,
})

/**
 * What a drawn grid's island props carry: the page it shows, as text, until its
 * own read answers. Never records: the grid draws a row from a record only once
 * it has read it, decorated and wired as its read returns it.
 */
export const drawnGridProp = (
  drawn: DrawnRows | undefined,
  columns: unknown
): { readonly drawn?: DrawnGridPage } =>
  drawn === undefined ? {} : { drawn: drawnGridPageOf(drawn, columns) }

/** What a drawn list's island props carry: its first page, without the text. */
export const drawnIslandProp = (
  drawn: DrawnRows | undefined
): { readonly drawn?: Pick<DrawnRows, 'records' | 'total' | 'at'> } =>
  drawn === undefined ? {} : { drawn: { records: drawn.records, total: drawn.total, at: drawn.at } }

/** The mark a drawn island's host carries, the one sign the mounter reads to let it wait. */
export const drawnHostMark = (drawn: unknown): { readonly 'data-island-drawn'?: '' } =>
  drawn === undefined ? {} : { 'data-island-drawn': '' }

/** The style of drawn rows: read and found, never pressed (`design/drawn-grid.tsx`). */
export { DRAWN_ROWS_STYLE } from '@/presentation/design/drawn-rows-style'

/**
 * A grid the server answers as its island would, its first page read from
 * `rows` and stamped with when it was read. A KPI's figure is never drawn from
 * rows: it comes from its planned aggregate (`planned-first-answer.ts`).
 */
export function withDrawnContent(component: Component, rows: readonly Row[]): Component {
  if (!readsAsServer(component) || component.type !== 'table') return component
  const drawn = drawnGrid(component, rows)
  if (drawn === undefined) return component
  return rewriteComponent(component, {
    props: { ...(component.props ?? {}), [DRAWN_CONTENT_KEY]: { ...drawn, at: Date.now() } },
  })
}

/**
 * A grid carrying the first page of a read it answered (`rows`, and the `total`
 * the read reported), drawn as {@link withDrawnContent} draws one, unless it
 * edits in place or shows no column. `text` prints its cells, where a record's
 * own text (`$record.`) is not what its columns show.
 */
export function withDrawnGridPage(
  component: Component,
  rows: readonly Row[],
  total: number,
  text?: CellText
): Component {
  const drawn = drawnGrid(component, rows, text)
  if (drawn === undefined) return component
  const limit = tableBindingOf(component)?.limit
  return rewriteComponent(component, {
    props: {
      ...(component.props ?? {}),
      [DRAWN_CONTENT_KEY]: {
        ...drawn,
        total: limit === undefined ? total : Math.min(total, limit),
        at: Date.now(),
      },
    },
  })
}

/** A KPI carrying the figure the server read for its reader: the island's planned aggregate. */
export function withDrawnFigure(component: Component, metric: number | null): Component {
  return rewriteComponent(component, {
    props: { ...(component.props ?? {}), [DRAWN_CONTENT_KEY]: { metric, at: Date.now() } },
  })
}

/** The record fields an item template names: its `$record.<field>` tokens and metadata fields. */
const templateFieldsOf = (template: unknown): readonly string[] => [
  ...new Set([
    ...scopedTokensIn(JSON.stringify(template ?? {}))
      .filter((token) => token.namespace === 'record')
      .map((token) => token.field.split('.')[0] as string),
    ...((keyOf(template, 'metadata') ?? []) as readonly { field: string }[]).map((m) => m.field),
  ]),
]

/**
 * A list's first page: each item's title and subtitle as its template prints
 * them, and `total`, how many records the read admits past that page. A list
 * whose page claimed to be the whole set would draw no way to the next one, and
 * announce every record loaded, until its own read answered.
 */
function drawnListRows(
  template: Readonly<Record<string, unknown>> | undefined,
  rows: readonly Row[],
  total: number
): DrawnRows | undefined {
  const title = keyOf(template, 'title')
  if (typeof title !== 'string' || rows.length === 0) return undefined
  const subtitle = keyOf(template, 'subtitle')
  const fields = templateFieldsOf(template)
  return {
    records: rows.map((row) => shapedRecord(row, fields)),
    total: Math.max(total, rows.length),
    text: rows.map((row) => [
      printed(title, row),
      ...(typeof subtitle === 'string' ? [printed(subtitle, row)] : []),
    ]),
  }
}

/**
 * A client-fetching `list` carrying its first page, read for its reader as its
 * island would read it: from the read the page data plan answers its island
 * with, when the render reads in process; else through the records gate (the
 * binding's filter and sort, its `limit` as the page size,
 * `listDisplay.maxItems` as the cap) or, bound to one of its table's views,
 * through that view's own records route. A list with no row to show, or one
 * the server cannot read as its island does, is returned as it was.
 */
export async function withDrawnList(component: Component, reader: ListReader): Promise<Component> {
  if (!isListIslandMode(component)) return component
  const binding = tableBindingOf(component)
  const tableName = binding?.table
  // A list over a read model is drawn from the read model's own read, as its rows answer it.
  const model = readsReadModel(binding)
  if (!model && !(reader.app.tables ?? []).some((table) => table.name === tableName))
    return component
  const display = componentField(component, 'listDisplay')
  const readsTable = !model && readsAsServer(component)
  const page = await listFirstPage(component, keyOf(display, 'maxItems'), { ...reader, readsTable })
  if (page === undefined) return component
  const pageRows = model
    ? page.rows
    : await labelledPageRows(page.rows, { ...reader, tableName: tableName as string })
  const template = keyOf(display, 'itemTemplate') as Row | undefined
  return withListPage(component, drawnListRows(template, pageRows, page.total), model)
}

/**
 * `component` carrying the first page drawn for it. A read model's page is its
 * island's first answer (`settled`): the page's data block carries no copy.
 */
function withListPage(
  component: Component,
  drawn: DrawnRows | undefined,
  settled: boolean
): Component {
  if (drawn === undefined) return component
  return rewriteComponent(component, {
    props: {
      ...(component.props ?? {}),
      [DRAWN_CONTENT_KEY]: settled ? { ...drawn, at: Date.now() } : drawn,
    },
  })
}

/** The marker a list reading one record carries: that record's item, as its item template prints it. */
export const DRAWN_ITEM_KEY = '_drawnItem'

/**
 * A list reading one record (`mode: single`) and drawing it by its item
 * template, carrying the record's item, its title and subtitle as the template
 * prints them, which its renderer draws as the mounted list draws an item. Any
 * other component, and a list drawing the record from a row template of its
 * own, come back as they were.
 */
export function withDrawnItem(component: Component, row: Row): Component {
  if (component.type !== 'list' || (component.children ?? []).length > 0) return component
  const display = componentField(component, 'listDisplay')
  const drawn = drawnListRows(keyOf(display, 'itemTemplate') as Row | undefined, [row], 1)
  if (drawn === undefined) return component
  return rewriteComponent(component, {
    props: { ...(component.props ?? {}), [DRAWN_ITEM_KEY]: drawn.text },
  })
}
