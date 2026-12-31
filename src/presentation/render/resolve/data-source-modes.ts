/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The four `dataSource.mode` resolvers — single, list, search, and the island
 * short-circuit's props — under the read plan `read-plan-gates.ts` composes;
 * the write half is `write-permission-gates.ts`.
 *
 * One module because the modes share a composition: the same access plan, field
 * filter and `withWritePermissionGates` stamp; `resolveByMode` is the dispatch.
 * The same gates applied one container down are `nested-table-gates.ts`.
 */

import { readsRowsAtRender } from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { candidateFieldsOf } from '@/domain/models/app/tables/fields/field-types/user/user-field-candidates-service'
import { INTRINSIC_ID_COLUMN } from '@/domain/models/app/tables/system-fields'
import { translatableFieldNamesOf } from '@/domain/models/app/tables/translatable-query-service'
import { displayLabelText, pageRecordOf } from '@/presentation/render/props/record-value-format'
import { withCallerTableView } from './caller-table-stamp'
import { channelSearchOf, withChannelFilter } from './channel-row-lists'
import {
  componentField,
  rewriteComponent,
  synthesizedComponent,
  tableBindingOf,
} from './component-rewrite'
import { expandBoundRows } from './conversation-rows'
import {
  SINGLE_RECORD_NOT_FOUND,
  validateDataSourceFields,
  withDataSourceError,
  type DataSourceDb,
  type DataSourceSectionResult,
} from './data-source-contracts'
import { withDrawnContent, withDrawnItem } from './drawn-island-content'
import { applyFieldLevelPermissions } from './field-permission-filter'
import { followedBy } from './followed-by-siblings'
import {
  boundManyToManyFields,
  narrowRecordToComponent,
  withManyToManyLinks,
} from './form-bound-record'
import { SEARCH_READ_WINDOW, searchWindowOf } from './fts-search-binding'
import { windowedSectionRows, withDrawnWindow } from './list-window-read'
import { bindRecordToButtonsWithin } from './page-record-buttons'
import { rowsForReader, withOpenTemplates } from './parts-for-reader'
import { withPlannedFirstAnswer } from './planned-first-answer'
import { gateInheritedRecord, holdsInheritedRecord, withheldFieldsProps } from './read-plan-gates'
import { restrictedColumnsForReader } from './reader-row-admission'
import { labelledPageRows, recordLabelsOf, withRecordLabels } from './record-display-labels'
import { substituteBoundRecord } from './record-repeat-expansion'
import { addressRowAttachments, recordAddresser } from './row-attachment-addresses'
import { withRowsBoundLine } from './rows-bound-line'
import { bindingQuery, sectionRows } from './section-rows'
import { readBoundRecordForCaller } from './single-record-read'
import { boundViewOf, readRowsThrough } from './view-route-rows'
import { bindReadRows } from './viewer-own-rows'
import { isReadWithheld } from './withheld-component'
import { withWritePermissionGates } from './write-permission-gates'
import type { NestedListBatch } from './nested-list-batch'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'
import type { PageSearchValue } from '@/domain/models/app/tables/page-search-service'
import type { ReadAccessPlan } from '@/domain/models/app/tables/read-access-plan-service'

/**
 * The names of the people a `user` field with `candidates` holds, as this
 * reader reads them (`_display`): its picker lists only the candidates, so a
 * person held who no longer is one is named from here, never shown as an id.
 */
function heldPeopleLabels(app: App, tableName: string, row: RecordRow): RecordRow {
  const labels = recordLabelsOf(row)
  // One person per picker: a list's label joins several names, which no one id may carry.
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  const single = table?.fields.filter((field) => !('allowMultiple' in field && field.allowMultiple))
  const held = candidateFieldsOf(single).flatMap(({ name }) => {
    const label = displayLabelText(labels?.[name])
    return label === undefined ? [] : [[name, label] as const]
  })
  return held.length === 0 ? {} : { _heldLabels: Object.fromEntries(held) }
}

/**
 * The star toggle bound to a detail page's record, drawn for a signed-in reader alone: favourites
 * belong to a person, and a session exists only in an app declaring `auth`. A visitor gets none.
 */
function favoritesStar(
  record: RecordRow,
  ctx: Pick<SingleModeOptions, 'tableName' | 'session'>
): readonly Component[] {
  const { id } = record
  const entityId = id === undefined || id === null ? '' : String(id)
  const star = {
    type: 'favorites-button',
    entityType: 'record',
    entityId,
    tableName: ctx.tableName,
  }
  return ctx.session === undefined ? [] : [synthesizedComponent(star)]
}

function applySingleRecordToComponent(
  component: Component,
  record: RecordRow,
  ctx: Pick<SingleModeOptions, 'app' | 'tableName' | 'plan' | 'db' | 'session'> & {
    pageFields: RecordRow
  }
): Component {
  const pageRecord = pageRecordOf(ctx.pageFields, ctx.tableName, ctx.db.recordText)
  // Its `crud` buttons act on this record, by the record's own id, as on a page bound to one.
  // A list drawing the record by its item template carries the item it prints.
  const substituted = bindRecordToButtonsWithin(
    withDrawnItem(substituteBoundRecord(component, pageRecord, ctx.tableName), pageRecord),
    record,
    ctx.tableName
  )
  const existingChildren = substituted.children ?? []
  const star = favoritesStar(record, ctx)
  // A list's children are its row template, copied per item: its star is drawn after it.
  const isList = component.type === 'list'
  return rewriteComponent(substituted, {
    children: isList ? existingChildren : [...existingChildren, ...star],
    ...(isList ? followedBy(star) : {}),
    props: {
      ...(substituted.props ?? {}),
      ...withheldFieldsProps(component, ctx.plan),
      _dataSourceBound: true,
      _record: narrowRecordToComponent(component, record),
      ...heldPeopleLabels(ctx.app, ctx.tableName, ctx.pageFields),
    },
  })
}

type RecordRow = Readonly<Record<string, unknown>>

interface SingleModeOptions {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly tableName: string
  readonly param: string | undefined
  readonly requestedFields: readonly string[] | undefined
  readonly routeParams: Readonly<Record<string, string>>
  readonly db: DataSourceDb
  readonly plan: ReadAccessPlan | undefined
  /** The many-to-many fields the component reads, whose links live in junction tables. */
  readonly manyToManyFields: ReturnType<typeof boundManyToManyFields>
  /** The one read the copies of a record binding in each row of a list share. */
  readonly nestedListBatch?: NestedListBatch | undefined
}

/**
 * Resolve a `mode: single` binding for this visitor.
 *
 * The record reaches the page (its `$record.*` text, a form's values, the island props), so
 * it is read through the records gate ({@link readBoundRecordForCaller}): among the rows the
 * binding's `filter` matches, the route parameter's row, or — with no `param` and no matching
 * URL segment (`/profile/edit`) — the first the visitor may read. A row outside the filter,
 * hidden by the row-level rule or in the trash answers as a missing one — the page's 404, so
 * ids cannot be probed — and a readable row arrives less the columns she may not read
 * (`denyWhenUnreadable` refuses the table first).
 */
async function resolveSingleMode(
  component: Component,
  options: SingleModeOptions
): Promise<Component | typeof SINGLE_RECORD_NOT_FOUND> {
  const { tableName, param, routeParams } = options
  const paramName = param ?? tableName
  const paramValue = routeParams[paramName]
  if (!paramValue && param !== undefined) {
    return withDataSourceError(component, `Error: route parameter "${paramName}" not found`)
  }
  const gatedRecord = await readBoundRecordForCaller({
    ...options,
    at: paramValue ? { param: paramName, value: paramValue } : 'first-readable',
    fields: options.requestedFields,
    binding: tableBindingOf(component),
    batch: options.nestedListBatch,
  })
  if (gatedRecord === undefined) return SINGLE_RECORD_NOT_FOUND
  const record = await withManyToManyLinks(gatedRecord, options)
  // Its attachment tokens are addresses, as in a list row; `_record` keeps the stored value.
  const address = recordAddresser(options.app, options.db.signFileUrl)
  const bound = await address(component, record, tableName)
  const labelled = await withRecordLabels(bound.record, options)
  const [pageFields = labelled] = await rowsForReader([labelled], component, options)
  return applySingleRecordToComponent(bound.tree, record, { ...options, tableName, pageFields })
}

export function checkFieldErrors(
  component: Component,
  tableName: string,
  requestedFields: readonly string[] | undefined,
  tableFields: readonly { readonly name: string }[]
): Component | undefined {
  if (!requestedFields || requestedFields.length === 0) return undefined
  // Every row carries its `id` without a declared field of that name: a binding may name it.
  const tableFieldNames = new Set([INTRINSIC_ID_COLUMN, ...tableFields.map((f) => f.name)])
  return validateDataSourceFields(component, tableName, requestedFields, tableFieldNames)
}

/** Who a server-side read of rows answers, and through which reader. */
interface CallerReadContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
}

/**
 * Resolve a list binding: its rows are drawn on the server, so they are read
 * through the records gate ({@link readRowsForCaller}) — the rows the row-level
 * rule shows this visitor, less the columns she may not read — and the pager's
 * total counts those rows alone. Only those rows' attachments get an address.
 */
async function resolveListMode(
  component: Component,
  tableName: string,
  ctx: CallerReadContext & {
    readonly requestedFields: readonly string[] | undefined
    readonly nestedListBatch?: NestedListBatch | undefined
    readonly nestedInRows?: boolean | undefined
    readonly search?: PageSearchValue | undefined
  }
): Promise<Component> {
  // A KPI, a grid, a chart and a board draw only what their island's planned
  // first read answers, read once for the drawing and the data block alike.
  const planned = await withPlannedFirstAnswer(component, tableName, ctx)
  if (planned !== undefined) return expandBoundRows(planned, [], undefined, ctx)
  const dataSource = tableBindingOf(component)
  const pagination = dataSource?.pagination
  const pageSize = pagination?.pageSize
  // A paged list drawn once on its page reads the window its page address names.
  const windowed = await windowedSectionRows(component, dataSource, tableName, ctx)
  const {
    rows,
    total: totalCount,
    bounded,
  } = windowed ?? (await sectionRows(dataSource, tableName, ctx))

  // `limit` caps the whole section, so the pager never offers a page it may not draw.
  const total = Math.min(totalCount, dataSource?.limit ?? totalCount)
  const paginationMeta =
    pageSize !== undefined ? { pageSize, totalCount: total, style: pagination?.style } : undefined
  const sign = ctx.db.signFileUrl
  const own = await bindReadRows(component, rows, ctx)
  const addressed = await addressRowAttachments({ ...own, app: ctx.app, tableName, sign })
  const labelled = await labelledPageRows(addressed.rows, { ...ctx, tableName })
  const pageRows = await rowsForReader(labelled, component, ctx)
  // A KPI or a grid draws its first answer from these rows (`drawn-island-content.ts`).
  const drawn = withDrawnWindow(withDrawnContent(addressed.component, pageRows), windowed)
  const expanded = await expandBoundRows(drawn, pageRows, paginationMeta, ctx)
  // Past the engine's bound, the section says how many of her rows it shows.
  return bounded ? withRowsBoundLine(expanded, { shown: rows.length, total }, ctx) : expanded
}

function buildSearchProps(
  component: Component,
  records: readonly Record<string, unknown>[],
  where: { readonly _searchServer?: string }
): Record<string, unknown> {
  const { table, view, searchFields, limit, bindTo } = tableBindingOf(component) ?? {}
  // `listDisplay` is the declarative search-first display config (itemTemplate,
  // emptyMessage, loadMore, highlight). Only `list` components carry it.
  const listDisplay = componentField(component, 'listDisplay')
  return {
    ...(component.props ?? {}),
    _searchMode: true,
    _searchRecords: JSON.stringify(records),
    _searchFields: JSON.stringify(searchFields ?? []),
    _searchLimit: limit ?? 0,
    _searchChildTemplate: JSON.stringify(component.children ?? []),
    // The table the rows come from, carried into the island props so the page's
    // one payload filter judges the search fields and the item template against
    // THIS table's hidden fields — not only against names hidden on every table,
    // which a readable field of the same name on another table would mask. The
    // view it reads through goes with it, so it is judged, for a reader the table
    // itself answers nothing, by the fields that view lists and by their rules.
    ...(typeof table === 'string' ? { _searchTable: table } : {}),
    ...(typeof view === 'string' ? { _searchView: view } : {}),
    ...where,
    // `bindTo` defers the query to an external `search-input` component; the list
    // then renders results only (no own input box) to avoid duplicate inputs.
    ...(bindTo !== undefined ? { _searchBindTo: bindTo } : {}),
    // Kept an OBJECT, not a JSON string: the props pass that resolves `$t:`
    // walks nested objects but reads a string whole, so a serialised
    // `emptyMessage: '$t:…'` reached the page as the raw key.
    ...(listDisplay !== undefined ? { _listDisplay: listDisplay } : {}),
  }
}

/**
 * Resolve a `mode: search` binding: the matching rows — every one when they fit
 * on one records page, the first `limit` otherwise, with each query then asked
 * of the database ({@link searchWindowOf}) — go into the island's props with the
 * text they print, read through the records gate ({@link readRowsForCaller}):
 * only the rows the row-level rule shows this visitor, each less the columns she
 * may not read.
 */
async function resolveSearchMode(
  component: Component,
  tableName: string,
  ctx: CallerReadContext & { readonly requestedFields: readonly string[] | undefined }
): Promise<Component> {
  const dataSource = tableBindingOf(component)
  const { rows } = await readRowsThrough(boundViewOf(ctx.app, dataSource), {
    app: ctx.app,
    tableName,
    session: ctx.session,
    db: ctx.db,
    query: { ...bindingQuery(dataSource, ctx.requestedFields), ...SEARCH_READ_WINDOW },
  })
  const shipped = searchWindowOf(dataSource, rows)
  const pageRows = shipped.rows.map((row) => pageRecordOf(row, tableName, ctx.db.recordText))
  const template = await withOpenTemplates(component, ctx, [['children']])
  return rewriteComponent(component, {
    props: buildSearchProps(template, pageRows, shipped.props),
  })
}

/** Resolves a validated component by mode (list/single/search) with field-level filtering. */
export async function resolveByMode(ctx: {
  readonly component: Component
  readonly app: App
  readonly table: NonNullable<ReturnType<NonNullable<App['tables']>['find']>>
  readonly session: SessionInfo | undefined
  readonly routeParams: Readonly<Record<string, string>>
  readonly db: DataSourceDb
  readonly plan: ReadAccessPlan | undefined
  readonly nestedListBatch?: NestedListBatch | undefined
  readonly nestedInRows?: boolean | undefined
}): Promise<DataSourceSectionResult> {
  // A form holding the record its page handed down has nothing left to fetch:
  // it is not a list, so no row of the table is read for it. Its record answers
  // the caller's read plan instead.
  if (holdsInheritedRecord(ctx.component)) return gateInheritedRecord(ctx.component, ctx.plan)
  const { table: tableName, fields: requestedFields, mode, param } = tableBindingOf(ctx.component)!
  // The plan's restricted set, never one derived here: the page withholds every
  // column the records API strips, on a table declaring no `permissions.fields`
  // too — less the columns a grant shows her on every row her list admits.
  // Bound to a view, its route serves only what it serves her: a channel condition
  // on a field it leaves out is dropped, and a field it leaves out prints nothing.
  const bound = boundViewOf(ctx.app, tableBindingOf(ctx.component))
  const restricted = bound?.leftOut ?? (await restrictedColumnsForReader({ ...ctx, tableName }))
  const viewed = await withCallerTableView(withWritePermissionGates(ctx), ctx)
  const translatable = translatableFieldNamesOf(ctx.app, tableName)
  const search = channelSearchOf(viewed, { table: ctx.table, restricted, translatable })
  const gated = withChannelFilter(viewed, ctx.table, restricted)
  // A grid drawn as its bare frame has no binding left to read rows by.
  if (isReadWithheld(gated) || tableBindingOf(gated) === undefined) return gated
  const { component: fc, fields: ff } =
    bound === undefined
      ? applyFieldLevelPermissions(gated, requestedFields, restricted)
      : { component: gated, fields: requestedFields }
  if (mode === 'single') {
    return resolveSingleMode(fc, {
      app: ctx.app,
      session: ctx.session,
      tableName,
      param,
      requestedFields: ff,
      routeParams: ctx.routeParams,
      db: ctx.db,
      plan: ctx.plan,
      nestedListBatch: ctx.nestedListBatch,
      manyToManyFields: boundManyToManyFields(fc, ctx.table, {
        ...ctx,
        requestedFields: ff,
      }).filter((field) => bound?.leftOut.has(field.fieldName) !== true),
    })
  }
  const reader = { app: ctx.app, session: ctx.session, db: ctx.db, requestedFields: ff }
  if (mode === 'search') return resolveSearchMode(fc, tableName, reader)
  // A gallery, a calendar, a timeline, a map or a tree draws none of its rows on
  // the server: its island reads them once it starts, so no row is read here (a
  // gallery joining the reader's own rows still gets them, read on their own).
  if (!readsRowsAtRender(fc.type)) return (await bindReadRows(fc, [], reader)).component
  const { nestedListBatch, nestedInRows } = ctx
  return resolveListMode(fc, tableName, { ...reader, nestedListBatch, nestedInRows, search })
}
