/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import {
  isRecordEditForm,
  readsRowsThroughIsland,
} from '@/domain/models/app/pages/bound-component-service'
import { readsRowsAtRender } from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { relatedReaderFor } from '@/domain/models/app/tables/row-read-admission-service'
import {
  alternateViewsForReader,
  readableColumnsOf,
} from '@/presentation/render/props/caller-table-inputs'
import { closedFieldsOf } from '@/presentation/render/props/closed-fields-for-reader'
import {
  componentForServedFields,
  servedTables,
} from '@/presentation/render/props/component-for-served-fields'
import { withOfferedRowActions } from '@/presentation/render/props/drawer-action-access'
import { gridConfigForReader } from '@/presentation/render/props/grid-config-for-reader'
import {
  isRecordViewForReader,
  ownRowsForReader,
  recordViewForReader,
  unreadableFieldsOf,
  type RecordViewForReader,
} from '@/presentation/render/props/record-view-for-reader'
import { isViewBoundSource } from '@/presentation/render/props/view-binding-inputs'
import { unreadFieldsOffered } from '@/presentation/render/props/writable-write-only-fields'
import {
  componentField,
  componentFields,
  keyOf,
  rewriteComponent,
  tableBindingOf,
} from './component-rewrite'
import { resolveIslandShortCircuit } from './data-source-rows'
import { drawsOwnRows } from './nested-row-lists'
import { withOpenTemplates } from './parts-for-reader'
import { isAnsweredWhole, tableAnswersFor } from './table-answers'
import { emptyDataBoundComponent, withheldComponent } from './withheld-component'
import type { DataSourceDb } from './data-source-contracts'
import type { CallerTableView, ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

/** The render-time-only key a drawer's related tables are stamped under, by table name. */
export const RELATED_CALLER_TABLES_KEY = '_relatedCallerTables'

interface StampContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly read: ReadTableAsCaller
}

const isDeclared = (app: App, tableName: unknown): tableName is string =>
  typeof tableName === 'string' && (app.tables ?? []).some((t) => t.name === tableName)

/** `read` asked once per table and view: every component of one content asks the same question. */
export const readOnce = (read: ReadTableAsCaller): ReadTableAsCaller => {
  const answers = new Map<string, ReturnType<ReadTableAsCaller>>()
  return (app, table, session, view) => {
    const key = `${table}\u0000${view ?? ''}`
    const known = answers.get(key)
    if (known !== undefined) return known
    const reading = read(app, table, session, view)
    // eslint-disable-next-line functional/immutable-data -- the per-section memo of the table's answer to one reader
    answers.set(key, reading)
    return reading
  }
}

/** Whether this answer refuses her the table, or the view she reads it through. */
const refusesReader = (callerTable: CallerTableView, view: string | undefined): boolean =>
  callerTable.refused === true || (view !== undefined && callerTable.boundView === undefined)

/**
 * What the reader is answered of a declared table, `undefined` for a name the
 * app does not declare and for one answered whole ({@link isAnsweredWhole}):
 * a component over it is drawn as declared.
 */
async function answerOf(ctx: StampContext, name: unknown, view?: string) {
  const table = (ctx.app.tables ?? []).find((candidate) => candidate.name === name)
  if (table === undefined) return undefined
  const callerTable = await ctx.read(ctx.app, table.name, ctx.session, view)
  return isAnsweredWhole(ctx.app, table, callerTable, view) ? undefined : { table, callerTable }
}

/** The declared table a component is bound to, and what its reader is answered of it. */
async function readingOf(component: Component, ctx: StampContext) {
  const binding = tableBindingOf(component)
  const view = typeof binding?.view === 'string' ? binding.view : undefined
  const answer = await answerOf(ctx, binding?.table, view)
  return answer && { ...answer, view, isRefused: refusesReader(answer.callerTable, view) }
}

const withProps = (component: Component, props: Record<string, unknown>): Component =>
  rewriteComponent(component, { props: { ...(component.props ?? {}), ...props } })

/**
 * The component as its reader receives it: built from the fields the view
 * serves her where the view alone admits her (`viewFields`,
 * `component-for-served-fields.ts`), as `forTableReader` answers for anyone the
 * table itself answers.
 */
const builtForReader = (
  component: Component,
  { table, callerTable }: { table: Tables[number]; callerTable: CallerTableView },
  { app }: StampContext,
  forTableReader: () => RecordViewForReader = () => component
): RecordViewForReader =>
  callerTable.viewFields === undefined
    ? forTableReader()
    : componentForServedFields(component, table, callerTable.viewFields, {
        keepsQuestions: servesNoAuthVisitor(app),
      })

/**
 * A grid: the table as its reader may see it, and — when it reads through one
 * of the table's views — that view's definition as the view's route answers
 * her. Its switcher loses every alternate view laid out by a field she may not
 * read, its configured columns every column on one and every row action
 * whose condition reads one, and its totals every one of them on one
 * (`grid-config-for-reader.ts`). Over a table whose list admits her no row, or
 * through a view that refuses her, it is drawn as a grid she may not read: the
 * frame alone, naming nothing of the table nor of the view.
 */
async function stampGrid(component: Component, ctx: StampContext): Promise<Component> {
  const reading = await readingOf(component, ctx)
  if (reading === undefined) return component
  if (reading.isRefused) return emptyDataBoundComponent(component)
  const { table, view, callerTable } = reading
  const { app, session } = ctx
  const reader = callerReaderFromSession(session, app)
  const offered = alternateViewsForReader(component, table, callerTable)
  const written = gridConfigForReader(offered, {
    app,
    table,
    closed: closedFieldsOf(table, callerTable, { app, reader, view }),
    relatedReader: relatedReaderFor(session),
  })
  const built = builtForReader(written, reading, ctx)
  if (built === 'withheld') return emptyDataBoundComponent(component)
  const columns = componentField(built, 'columns') as readonly unknown[] | undefined
  const readable = withOfferedRowActions(
    view === undefined ? readableColumnsOf(columns, table, callerTable) : columns,
    { unreadable: unreadableFieldsOf(table, component, callerTable) }
  )
  return rewriteComponent(withProps(built, { _callerTable: callerTable }), {
    ...(readable !== columns && { columns: readable }),
  })
}

/**
 * A board, a calendar, a timeline, a chart or a KPI — or any component reading
 * through a view: the table as its reader may see it, and its own configuration
 * without a dimension on a field she may not read — or withheld, when it cannot
 * be drawn without that field (`record-view-for-reader.ts`). Through a view, the
 * view's route decides what she reads: its grant, not the table's, so a public
 * view admits a visitor, and a view that refuses her withholds the component.
 */
async function stampRecordView(component: Component, ctx: StampContext): Promise<Component> {
  const reading = await readingOf(component, ctx)
  if (reading === undefined) return component
  // A table whose list admits her no row is withheld, through a view or not;
  // else, through a view, the view's route decides.
  if (reading.isRefused) return withheldComponent(component)
  const { table, callerTable } = reading
  const built = builtForReader(component, reading, ctx, () =>
    recordViewForReader(component, table, callerTable)
  )
  if (built === 'withheld') return withheldComponent(component)
  // A map or a tree of someone who reads the table is drawn as its author wrote it.
  const isStamped = isRecordViewForReader(component) || readsRowsThroughIsland(component)
  return isStamped || callerTable.viewFields !== undefined
    ? withProps(built, { _callerTable: callerTable })
    : component
}

/**
 * A list: the table it reads, as its reader may see it, through its view when
 * it reads one. Its island is handed the option labels of the table's select
 * fields (`recordText`) only for the fields this answer lets her read
 * (`withRecordTextProp`). A list the answer refuses her is withheld, with its
 * item template, whose `$record.` references name the table's fields.
 *
 * Built from the fields a view serves her, its island props are made again from
 * what is left of it (`resolveIslandShortCircuit`): they are stamped before the
 * reader is known, from the configuration and the table as written.
 */
async function stampListTable(component: Component, ctx: StampContext): Promise<Component> {
  const reading = await readingOf(component, ctx)
  if (reading === undefined) return component
  if (reading.isRefused) return withheldComponent(component)
  const { table, callerTable } = reading
  if (callerTable.viewFields === undefined) {
    return withProps(component, { _callerTable: callerTable })
  }
  const written = Object.entries(component.props ?? {}).filter(([key]) => !key.startsWith('_list'))
  const built = builtForReader(
    rewriteComponent(component, { props: Object.fromEntries(written) }),
    reading,
    ctx
  )
  if (built === 'withheld') return withheldComponent(component)
  const stamped = withProps(built, { _callerTable: callerTable })
  const tables = servedTables(ctx.app.tables ?? [], table.name, callerTable.viewFields)
  return resolveIslandShortCircuit(stamped, {}, { ...ctx.app, tables }) ?? stamped
}

/** Whether the server fills a component from its `children`, applying the filter its author wrote. */
const isFilledByServer = (component: Component): boolean =>
  componentFields(component.props ?? {})['_dataSourceBound'] === true ||
  (drawsOwnRows(component) &&
    readsRowsAtRender(component.type) &&
    !readsRowsThroughIsland(component))

/** Whether a component asks for rows of its own by a condition or an order: not for one record. */
const asksOwnRows = (component: Component): boolean => {
  const { filter, sort, mode } = tableBindingOf(component) ?? {}
  if (component.type === 'form' || component.type === 'sheet' || mode === 'single') return false
  return (filter !== undefined || sort !== undefined) && !isFilledByServer(component)
}

/**
 * A component asking for its rows by its own `filter` or `sort`, as its reader
 * is answered them (`ownRowsForReader`), before anything is made of its binding:
 * the address of its first read, and a list's island props, made again here.
 */
async function withOwnRows(component: Component, ctx: StampContext): Promise<Component> {
  const reading = asksOwnRows(component) ? await readingOf(component, ctx) : undefined
  if (reading === undefined || reading.isRefused) return component
  const asked = ownRowsForReader(component, reading.table, reading.callerTable)
  if (asked === component) return component
  if (asked !== 'withheld') return resolveIslandShortCircuit(asked, {}, ctx.app) ?? asked
  return component.type === 'table'
    ? emptyDataBoundComponent(component)
    : withheldComponent(component)
}

/** A record drawer: the table it edits, as its reader may see it. */
async function stampOwnTable(component: Component, ctx: StampContext): Promise<Component> {
  const answer = await answerOf(ctx, tableBindingOf(component)?.table)
  return answer ? withProps(component, { _callerTable: answer.callerTable }) : component
}

/**
 * The table a form draws inputs for: an edit form's — its `crud` update
 * action's table, or, for a form bound to one record with no action of its
 * own, which the renderer turns into an update form, the table it is bound to
 * — or the table a sign-in or sign-up form is bound to, whose fields it draws.
 * `undefined` for any other form (a page form never creates a row).
 */
function recordFormTable(component: Component): unknown {
  const { action, dataSource } = componentFields(component)
  if (action === undefined) {
    return keyOf(dataSource, 'mode') === 'single' ? keyOf(dataSource, 'table') : undefined
  }
  if (keyOf(action, 'type') === 'auth') return keyOf(dataSource, 'table')
  if (keyOf(action, 'type') !== 'crud') return undefined
  return keyOf(action, 'operation') === 'update' ? keyOf(action, 'table') : undefined
}

/**
 * Whether the table a form writes into refuses her: no row her list admits
 * (`refused`), or a read rule that answers her no permission map at all, as the
 * table's routes do (404).
 */
const refusesForm = ({ refused, permissionMap }: CallerTableView): boolean =>
  refused === true || permissionMap === undefined

/**
 * An edit form: the table it writes into, as its reader may see it. Its
 * controls are drawn from that answer (`updateFieldDefsForReader`). An edit
 * form over a table that refuses her is withheld, whatever her update grant:
 * the records API answers her update as one of a record that does not exist.
 */
async function stampRecordForm(component: Component, ctx: StampContext): Promise<Component> {
  const answer = await answerOf(ctx, recordFormTable(component))
  if (answer === undefined) return component
  const { table, callerTable } = answer
  if (refusesForm(callerTable) && isRecordEditForm(component)) return withheldComponent(component)
  // A field she writes unread is in no permission map: the save's own write predicate decides.
  const reader = callerReaderFromSession(ctx.session, ctx.app)
  const unread = unreadFieldsOffered(component, table.name, { app: ctx.app, reader })
  return withProps(component, { _callerTable: callerTable, _writableWriteOnly: unread })
}

/** A drawer's related sections: each related table, as the drawer's reader may see it. */
async function stampRelatedSections(component: Component, ctx: StampContext): Promise<Component> {
  const { related } = componentFields(component)
  if (!Array.isArray(related) || related.length === 0) return component
  const names = new Set(related.map((entry: unknown) => keyOf(entry, 'table')))
  const answers = await Promise.all([...names].map((name) => answerOf(ctx, name)))
  const byTable: readonly (readonly [string, CallerTableView])[] = answers.flatMap((answer) =>
    answer === undefined ? [] : [[answer.table.name, answer.callerTable]]
  )
  if (byTable.length === 0) return component
  return withProps(component, { [RELATED_CALLER_TABLES_KEY]: Object.fromEntries(byTable) })
}

/** Who asks, of which app, and through which reads. */
interface ReaderOfPage {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
}

/**
 * Whether the table itself answers a component's reader: nothing refuses her
 * it, and no view of it admits her alone. True as well of a component naming no
 * declared table, and where {@link withCallerTableView} stamps nothing.
 */
export async function isAnsweredByTable(
  component: Component,
  { app, session, db }: ReaderOfPage
): Promise<boolean> {
  const read = tableAnswersFor(app, db)
  if (read === undefined) return true
  if (component.type === 'form') {
    const table = recordFormTable(component)
    return !isDeclared(app, table) || !refusesForm(await read(app, table, session))
  }
  const reading = await readingOf(component, { app, session, read })
  return reading === undefined || !(reading.isRefused || reading.callerTable.viewFields)
}

/**
 * Stamp what this caller may see of a component's table into its props
 * (`props._callerTable`, or {@link RELATED_CALLER_TABLES_KEY} for a drawer's
 * related tables): the views the table API lists her and the permission map it
 * answers her, computed by that API's own programs (`db.readTableAsCaller`) —
 * never by a second permission model here. Every surface that names the fields
 * of a table, or offers an input for one, is narrowed to it by the same two
 * questions (`caller-table-inputs.ts`: `readableFieldsOf`, `writableFieldsOf`):
 * a grid's views, permissions, field list and columns, an edit form's
 * controls, a drawer's related columns, a list's option labels, and the dimensions of a board,
 * a calendar, a timeline or a chart. Where one of the table's views alone admits
 * her, any component reading through it, whatever its type, is built from the
 * fields that view serves her (`component-for-served-fields.ts`).
 *
 * Applied AFTER the read gate, to a component it left bound. A no-op where a
 * page names its tables as declared (`tableAnswersFor`): the operator console
 * mounted in an app, and a render outside the page route funnel
 * (`renderWithCache`, unit tests). A static build is NOT one of them: it renders
 * every page through that funnel, so it is stamped exactly as a live anonymous
 * request is.
 *
 * An app with no `auth` block is stamped too: its visitor is told of the
 * fields, choices and views the records API serves her, and a component over a
 * table answering her whole (`isAnsweredWhole`) stays as declared.
 *
 * Whatever its stamp, the template its island fills from a record (a card, a
 * drawer's content) leaves here without the parts standing on a field closed to
 * her (`parts-for-reader.ts`).
 */
export async function withCallerTableView(
  component: Component,
  ctx: ReaderOfPage
): Promise<Component> {
  const read = tableAnswersFor(ctx.app, ctx.db)
  if (read === undefined) return component
  const { app, session } = ctx
  const stampCtx = { app, session, read: readOnce(read) }
  const own = await withOwnRows(component, stampCtx)
  const asked = { app, session, db: { readTableAsCaller: stampCtx.read } }
  return withOpenTemplates(await stampedFor(own, stampCtx), asked)
}

/** The component stamped with its table's answer, by its type; as it is when its type takes none. */
async function stampedFor(component: Component, stampCtx: StampContext): Promise<Component> {
  if (component.type === 'table') return stampGrid(component, stampCtx)
  if (component.type === 'form') return stampRecordForm(component, stampCtx)
  if (component.type === 'list') return stampListTable(component, stampCtx)
  if (component.type === 'sheet') {
    return stampRelatedSections(await stampOwnTable(component, stampCtx), stampCtx)
  }
  if (isRecordViewForReader(component) || isViewBoundSource(tableBindingOf(component))) {
    return stampRecordView(component, stampCtx)
  }
  return component
}
