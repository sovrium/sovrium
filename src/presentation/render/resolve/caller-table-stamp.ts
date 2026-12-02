/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { writableWriteOnlyFields } from '@/domain/models/app/tables/field-write-permission-service'
import {
  alternateViewsForReader,
  readableColumnsOf,
} from '@/presentation/render/props/caller-table-inputs'
import {
  isRecordViewForReader,
  recordViewForReader,
} from '@/presentation/render/props/record-view-for-reader'
import { isViewBoundSource } from '@/presentation/render/props/view-binding-inputs'
import { componentFields, keyOf, rewriteComponent, tableBindingOf } from './component-rewrite'
import {
  emptyDataBoundComponent,
  isRecordEditForm,
  readsRowsThroughIsland,
  withheldComponent,
} from './withheld-component'
import type { DataSourceDb } from './data-source-contracts'
import type { CallerTableView, ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component, ComponentOfType } from '@/domain/models/app/pages/components'

/** The render-time-only key a drawer's related tables are stamped under, by table name. */
export const RELATED_CALLER_TABLES_KEY = '_relatedCallerTables'

interface StampContext {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly read: ReadTableAsCaller
}

const isDeclared = (app: App, tableName: unknown): tableName is string =>
  typeof tableName === 'string' && (app.tables ?? []).some((t) => t.name === tableName)

/** Whether this answer refuses her the table, or the view she reads it through. */
const refusesReader = (callerTable: CallerTableView, view: string | undefined): boolean =>
  callerTable.refused === true || (view !== undefined && callerTable.boundView === undefined)

const withProps = (component: Component, props: Record<string, unknown>): Component =>
  rewriteComponent(component, { props: { ...(component.props ?? {}), ...props } })

/**
 * A grid: the table as its reader may see it, and — when it reads through one
 * of the table's views — that view's definition as the view's route answers
 * her. Its configured columns lose every column on a field she may not read,
 * and its switcher every alternate view laid out by one. Over a table whose
 * list admits her no row it is drawn as a grid she may not read: no grid.
 */
async function stampGrid(
  component: ComponentOfType<'table'>,
  ctx: StampContext
): Promise<Component> {
  const binding = tableBindingOf(component)
  const table = (ctx.app.tables ?? []).find((t) => t.name === binding?.table)
  if (table === undefined) return component
  const view = typeof binding?.view === 'string' ? binding.view : undefined
  const callerTable = await ctx.read(ctx.app, table.name, ctx.session, view)
  // A table whose list admits her no row is drawn as one she may not read,
  // through a view or not: the grid bound to the table, naming nothing of the view.
  if (callerTable.refused === true) return emptyDataBoundComponent(component)
  const { columns } = component
  const readable = view === undefined ? readableColumnsOf(columns, table, callerTable) : columns
  return alternateViewsForReader(
    rewriteComponent(withProps(component, { _callerTable: callerTable }), {
      ...(readable !== columns && { columns: readable }),
    }),
    table,
    callerTable
  )
}

/**
 * A board, a calendar, a timeline, a chart or a KPI — or any record component
 * reading through a view: the table as its reader may see it, and its own
 * configuration without a dimension on a field she may not read — or
 * withheld, when it cannot be drawn without that field
 * (`record-view-for-reader.ts`). Through a view, the view's route decides
 * what she reads: its grant, not the table's, so a public view admits a
 * visitor, and a view that refuses her withholds the component.
 */
async function stampRecordView(component: Component, ctx: StampContext): Promise<Component> {
  const binding = tableBindingOf(component)
  const table = (ctx.app.tables ?? []).find((t) => t.name === binding?.table)
  if (table === undefined) return component
  const view = typeof binding?.view === 'string' ? binding.view : undefined
  const callerTable = await ctx.read(ctx.app, table.name, ctx.session, view)
  // A table whose list admits her no row is withheld, through a view or not;
  // else, through a view, the view's route decides.
  if (refusesReader(callerTable, view)) return withheldComponent(component)
  const forReader = recordViewForReader(component, table, callerTable)
  if (forReader === 'withheld') return withheldComponent(component)
  return withProps(forReader, { _callerTable: callerTable })
}

/**
 * A list: the table it reads, as its reader may see it, through its view when
 * it reads one. Its island is handed the option labels of the table's select
 * fields (`recordText`) only for the fields this answer lets her read
 * (`withRecordTextProp`). A list the answer refuses her is withheld, with its
 * item template, whose `$record.` references name the table's fields.
 */
async function stampListTable(component: Component, ctx: StampContext): Promise<Component> {
  const binding = tableBindingOf(component)
  const table = binding?.table
  if (!isDeclared(ctx.app, table)) return component
  const view = typeof binding?.view === 'string' ? binding.view : undefined
  const callerTable = await ctx.read(ctx.app, table, ctx.session, view)
  if (refusesReader(callerTable, view)) return withheldComponent(component)
  return withProps(component, { _callerTable: callerTable })
}

/** A record drawer: the table it edits, as its reader may see it. */
async function stampOwnTable(component: Component, ctx: StampContext): Promise<Component> {
  const table = tableBindingOf(component)?.table
  if (!isDeclared(ctx.app, table)) return component
  return withProps(component, { _callerTable: await ctx.read(ctx.app, table, ctx.session) })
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
 * An edit form: the table it writes into, as its reader may see it. Its
 * controls are drawn from that answer (`updateFieldDefsForReader`). An edit
 * form over a table that refuses her is withheld, whatever her update grant:
 * the records API answers her update as one of a record that does not exist.
 */
async function stampRecordForm(component: Component, ctx: StampContext): Promise<Component> {
  const table = recordFormTable(component)
  if (!isDeclared(ctx.app, table)) return component
  const callerTable = await ctx.read(ctx.app, table, ctx.session)
  // Refused: no row her list admits (`refused`), or a read rule that answers
  // her no permission map at all, as the table's routes do (404).
  const refused = callerTable.refused === true || callerTable.permissionMap === undefined
  if (refused && isRecordEditForm(component)) return withheldComponent(component)
  // A write-only field is in no permission map (nobody reads it), yet its write
  // rule may let her set it: the save's own write predicate decides.
  const writeOnly = writableWriteOnlyFields(
    ctx.app,
    table,
    callerReaderFromSession(ctx.session, ctx.app)
  )
  return withProps(component, { _callerTable: callerTable, _writableWriteOnly: writeOnly })
}

/** A drawer's related sections: each related table, as the drawer's reader may see it. */
async function stampRelatedSections(component: Component, ctx: StampContext): Promise<Component> {
  const { related } = componentFields(component)
  if (!Array.isArray(related) || related.length === 0) return component
  const names = [
    ...new Set(
      related
        .map((entry: unknown) => keyOf(entry, 'table'))
        .filter((name): name is string => isDeclared(ctx.app, name))
    ),
  ]
  if (names.length === 0) return component
  const byTable: Readonly<Record<string, CallerTableView>> = Object.fromEntries(
    await Promise.all(
      names.map(async (name) => [name, await ctx.read(ctx.app, name, ctx.session)] as const)
    )
  )
  return withProps(component, { [RELATED_CALLER_TABLES_KEY]: byTable })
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
 * a calendar, a timeline or a chart.
 *
 * Applied AFTER the read gate, to a component it left bound. A no-op where no
 * reader was injected — a render outside the page route funnel
 * (`renderWithCache`): the operator console's mounted surfaces and unit tests.
 * A static build is NOT one of them: it renders every page through that
 * funnel, so it is stamped exactly as a live anonymous request is.
 *
 * Also a no-op in an app without `auth`, and not because its visitor reads
 * everything: the read gate already answered her as the records API does
 * (`noAuthReadPlan`, `read-plan-gates.ts`), so the rows a component is drawn
 * from hold only the rows her table's read rule admits and only the fields
 * her grants let her read, and an island that reads for itself reads through
 * the records API. What is left unstamped there is configuration: the columns
 * and dimensions its author named, and no permission map.
 */
export async function withCallerTableView(
  component: Component,
  ctx: {
    readonly app: App
    readonly session: SessionInfo | undefined
    readonly db: DataSourceDb
  }
): Promise<Component> {
  const read = ctx.db.readTableAsCaller
  if (!ctx.app.auth || read === undefined) return component
  const stampCtx = { app: ctx.app, session: ctx.session, read }
  if (component.type === 'table') return stampGrid(component, stampCtx)
  if (component.type === 'form') return stampRecordForm(component, stampCtx)
  if (component.type === 'list') return stampListTable(component, stampCtx)
  if (component.type === 'sheet') {
    return stampRelatedSections(await stampOwnTable(component, stampCtx), stampCtx)
  }
  const throughView =
    readsRowsThroughIsland(component) && isViewBoundSource(tableBindingOf(component))
  if (isRecordViewForReader(component) || throughView) {
    return stampRecordView(component, stampCtx)
  }
  return component
}
