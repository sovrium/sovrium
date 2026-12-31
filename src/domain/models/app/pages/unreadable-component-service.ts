/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page leaves out for the tables its reader may not read, for a press of
 * one of its buttons: a component the page withholds holds no button, a grid
 * keeps its bare frame, and a section keeps nothing its rows would have filled.
 * A form on a table she may add to and not read is drawn, so its button is hers.
 *
 * Each question is the page's own: the plan a component is drawn under and the
 * cards it keeps (`component-read-plan-service.ts`), what it becomes when that
 * plan refuses her (`bound-component-service.ts`), the grant of the view it
 * reads through (`view-read-grant-service.ts`), and whether her list of the
 * table admits any row at all (`row-read-admission-service.ts`). The one answer
 * no config gives is the rows an assignment names: a table that opens to her
 * through one is taken as open here, and the record a press names is judged
 * when the press is.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  callerReaderFromSession,
  callerTableGate,
  type CallerReader,
} from '@/domain/models/app/tables/caller-record-gate-service'
import {
  relatedReaderFor,
  rowReadAdmission,
  signedOutRowAdmission,
} from '@/domain/models/app/tables/row-read-admission-service'
import { viewGrantAdmits } from '@/domain/models/app/tables/view-read-grant-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { isAccountPartOffered } from './account-part-offer-service'
import {
  drawsThroughViewRoute,
  isRecordEditForm,
  readsThroughDeclaredView,
  unreadableShapeOf,
  type UnreadableShape,
} from './bound-component-service'
import { pruneNodes } from './component-prune-service'
import {
  componentRenderPlan,
  plannedTableOf,
  readsSharedRecords,
  withReadableCards,
  type TableReader,
} from './component-read-plan-service'
import type { App } from '@/domain/models/app'

type Node = Readonly<Record<string, unknown>>
type Shape = 'served' | UnreadableShape

const fieldOf = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

/**
 * Whether her list of a table admits her no row, whatever its rows are. Her
 * assignments may open some of them, so a reader holding one is not answered
 * here.
 */
const listsNoRow = (app: App, tableName: string, reader: CallerReader | undefined): boolean => {
  if (servesNoAuthVisitor(app)) return false
  if (reader === undefined) return signedOutRowAdmission(app, tableName).kind === 'no-row'
  if (reader.isUnrestricted || reader.accessRoles.length > 0) return false
  return rowReadAdmission(app, tableName, relatedReaderFor(reader), new Map()).kind === 'no-row'
}

/** Whether the records of a table answer her: its read grant, its row rule, its list. */
const tableServes = (app: App, tableName: string, reader: TableReader): boolean => {
  const caller = callerReaderFromSession(reader.session, app)
  const gate = callerTableGate(app, tableName, caller, reader.unlockedReadPasswords)
  return gate.kind === 'open' && !listsNoRow(app, tableName, caller)
}

/** Whether the records route of the view `key` answers her. */
const viewServes = (app: App, tableName: string, key: unknown, reader: TableReader): boolean => {
  const view = findViewByKey(
    app.tables?.find((table) => table.name === tableName)?.views,
    String(key)
  )
  if (view === undefined) return false
  const caller = callerReaderFromSession(reader.session, app)
  const asked =
    caller === undefined
      ? { role: '', groups: [], anonymous: true }
      : {
          role: caller.role,
          groups: caller.groups,
          adminEquivalent: isAdminEquivalent(caller.role, app),
        }
  const gate = callerTableGate(app, tableName, caller, reader.unlockedReadPasswords)
  return viewGrantAdmits(view, asked, gate.kind === 'open') && !listsNoRow(app, tableName, caller)
}

/**
 * The shape of a component reading through a view, whose own route decides. In
 * an app with no sign-in a grid or a board keeps its place whatever that route
 * answers, and a section there keeps its own fields.
 */
const shapeThroughView = (node: Node, tableName: string, app: App, reader: TableReader): Shape => {
  const { dataSource } = node
  if (viewServes(app, tableName, fieldOf(dataSource, 'view'), reader)) return 'served'
  if (!servesNoAuthVisitor(app)) return unreadableShapeOf(node)
  return readsThroughDeclaredView(node, tableName) ? 'served' : 'childless'
}

/** The shape of a component bound to a table itself. */
const shapeOverTable = (node: Node, tableName: string, app: App, reader: TableReader): Shape => {
  const matchedTable = plannedTableOf(app, tableName)
  const plan = componentRenderPlan(node, { ...reader, matchedTable, app })
  if (plan?.allowed === false) return unreadableShapeOf(node)
  // A sheet draws its frame before a record is picked, and a grid of records
  // shared with her is drawn whatever her role reads.
  if (node['type'] === 'sheet' || readsSharedRecords(node, matchedTable)) return 'served'
  if (tableServes(app, tableName, reader)) return 'served'
  return servesNoAuthVisitor(app) ? 'childless' : unreadableShapeOf(node)
}

/** The table an edit form with no binding of its own writes to. */
const editedTableOf = (node: Node, app: App): unknown =>
  !servesNoAuthVisitor(app) && isRecordEditForm(node) ? fieldOf(node['action'], 'table') : undefined

/** What the page serves `reader` of one component. */
const shapeFor = (node: unknown, app: App, reader: TableReader): Shape => {
  if (!isRecord(node)) return 'served'
  if (!isAccountPartOffered(node, app, reader.session)) return 'withheld'
  const name = fieldOf(node['dataSource'], 'table') ?? editedTableOf(node, app)
  if (typeof name !== 'string') return 'served'
  const table = plannedTableOf(app, name)
  // A binding naming no declared table is a system source, read by its own route.
  if (table === undefined) return 'served'
  return drawsThroughViewRoute(node, table)
    ? shapeThroughView(node, name, app, reader)
    : shapeOverTable(node, name, app, reader)
}

/** A component as its shape leaves it; one that leaves the page is dropped before this. */
const reshaped = (node: object, shape: Shape): object => {
  if (shape === 'served') return node
  if (shape === 'childless') return { ...node, children: undefined }
  const { type, id, props, label } = node as Node
  return shape === 'frame' ? { type, id, props } : { type, id, label }
}

/** `components` as the page serves them to `reader` over the tables they are bound to. */
export const withoutUnreadableComponents = (
  components: readonly unknown[],
  app: App,
  reader: TableReader
): readonly unknown[] =>
  pruneNodes(components, {
    // A KPI keeps its card and its label.
    keep: (node) => fieldOf(node, 'type') === 'kpi' || shapeFor(node, app, reader) !== 'withheld',
    reshape: (node) => withReadableCards(reshaped(node, shapeFor(node, app, reader)), app, reader),
  })

/** What a page reads its own record from. */
export interface RecordPage {
  readonly collection?: unknown
  readonly dataSource?: unknown
}

/**
 * Whether `reader` may read the record a page is about: the one its address
 * names (`collection`), or the one its own `dataSource` binds in `mode:
 * single`. A page about records she may not read answers her as one that does
 * not exist, at every address; so does a page read through a view whose route
 * refuses her. A page about no record is always readable.
 */
export const readsPageRecord = (page: RecordPage, app: App, reader: TableReader): boolean => {
  const collected = fieldOf(page.collection, 'table')
  if (typeof collected === 'string' && !tableServes(app, collected, reader)) return false
  const { dataSource } = page
  const bound = fieldOf(dataSource, 'table')
  if (typeof bound !== 'string' || fieldOf(dataSource, 'mode') !== 'single') return true
  const view = fieldOf(dataSource, 'view')
  const declared = app.tables?.find((table) => table.name === bound)
  return view !== undefined && findViewByKey(declared?.views, String(view)) !== undefined
    ? viewServes(app, bound, view, reader)
    : tableServes(app, bound, reader)
}
