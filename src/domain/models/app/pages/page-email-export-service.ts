/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { sessionReachesPageBinding } from './page-automation-binding-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * What a page's `openEmailExport` button (Email this list) admits, read by
 * BOTH its render gate and its route, so the button drawn and the send
 * answered cannot disagree.
 *
 * The route `POST /api/tables/{table}/export/email` exists only for a send a
 * page declares: some page the sender may open (its `access`, through the
 * nodes it shows her) places an `openEmailExport` action naming the send's
 * table (resolved as the button's table is: its id or its name), exactly the
 * send's view (an action with no `view` admits a send with no view, and only
 * that), and listing the send's format (both when `formats` is omitted).
 *
 * The walk is the page press's (`sessionReachesPageBinding`): every page's
 * component tree at any depth, the component templates it places included, and
 * it fails closed. An action read off a template before its `vars` are
 * substituted names a table or view that resolves to nothing, so it admits
 * nothing. Which pages hold such an action at all is read once per config.
 */

/** The formats a send may name. */
export type EmailExportFormat = 'csv' | 'xlsx'

/** The formats an action admits when it lists none. */
const ALL_FORMATS: readonly EmailExportFormat[] = ['csv', 'xlsx']

/** What an `openEmailExport` action names, as authored. */
export interface EmailExportAction {
  readonly table: string
  readonly view?: string
  readonly formats?: readonly string[]
}

/** One send, as the route resolved it: the table, the view's id (none for none), the format. */
export interface EmailExportSend {
  readonly tableName: string
  readonly viewId: string | undefined
  readonly format: EmailExportFormat
}

type Page = NonNullable<App['pages']>[number]

/** The `openEmailExport` action an action value is, or `undefined`. */
const asEmailExportAction = (value: unknown): EmailExportAction | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { action: kind, table, view, formats } = value as Readonly<Record<string, unknown>>
  if (kind !== 'openEmailExport' || typeof table !== 'string') return undefined
  return {
    table,
    ...(typeof view === 'string' ? { view } : {}),
    ...(Array.isArray(formats) ? { formats: formats.map(String) } : {}),
  }
}

/** The `openEmailExport` action a component node carries as its own `action`. */
export const openEmailExportActionOf = (node: unknown): EmailExportAction | undefined =>
  typeof node === 'object' && node !== null
    ? asEmailExportAction((node as { readonly action?: unknown }).action)
    : undefined

/**
 * Every `openEmailExport` action held anywhere in `value`, its `children`
 * aside (the walk visits those as nodes of their own): a button's `action`, a
 * menu item's, a prop's. Searched through every key, so a component that grows
 * a new place to hold an action is not silently missed.
 */
const emailExportActionsIn = (value: unknown): readonly EmailExportAction[] => {
  if (value === null || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap(emailExportActionsIn)
  const own = asEmailExportAction(value)
  const nested = Object.entries(value as Readonly<Record<string, unknown>>)
    .filter(([key]) => key !== 'children')
    .flatMap(([, child]) => emailExportActionsIn(child))
  return own === undefined ? nested : [own, ...nested]
}

/** What an action resolves to: its table, and its view's id (`null` for no view). */
export interface EmailExportTarget {
  readonly table: NonNullable<App['tables']>[number]
  readonly viewId: string | null
}

/**
 * The table and view an action names, resolved as the route resolves a send:
 * `undefined` when either names nothing the config declares, so the button is
 * not drawn and no send is admitted through it.
 */
export const resolveEmailExportAction = (
  app: App,
  action: EmailExportAction
): EmailExportTarget | undefined => {
  const table = findTableByIdOrName(app.tables, action.table)
  if (table === undefined) return undefined
  // eslint-disable-next-line unicorn/no-null -- `null` is "no view", kept apart from "a view that resolves to nothing"
  if (action.view === undefined) return { table, viewId: null }
  const view = findViewByKey(table.views, action.view)
  return view === undefined ? undefined : { table, viewId: String(view.id) }
}

/** Whether one action admits `send`: its table, exactly its view, and a format it lists. */
export const emailExportActionAdmits = (
  app: App,
  action: EmailExportAction,
  send: EmailExportSend
): boolean => {
  const target = resolveEmailExportAction(app, action)
  if (target === undefined || target.table.name !== send.tableName) return false
  // eslint-disable-next-line unicorn/no-null -- as above
  if (target.viewId !== (send.viewId ?? null)) return false
  return (action.formats ?? ALL_FORMATS).includes(send.format)
}

/** Whether `value` holds an `openEmailExport` action anywhere, `children` included. */
const holdsAnyAction = (value: unknown): boolean => {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some(holdsAnyAction)
  return asEmailExportAction(value) !== undefined || Object.values(value).some(holdsAnyAction)
}

/** Whether a node holds an action admitting `send`. */
const bindsSend = (app: App, send: EmailExportSend) => (node: unknown) =>
  emailExportActionsIn(node).some((action) => emailExportActionAdmits(app, action, send))

/** Per config, the pages holding any `openEmailExport` action; a reload builds a new `App`. */
const pagesWithActionByApp = new WeakMap<App, readonly Page[]>()

const pagesWithAnyAction = (app: App): readonly Page[] => {
  const cached = pagesWithActionByApp.get(app)
  if (cached !== undefined) return cached
  const templatesHold = holdsAnyAction(app.components ?? [])
  const pages = (app.pages ?? []).filter(
    (page) => templatesHold || holdsAnyAction(page.components ?? [])
  )
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  pagesWithActionByApp.set(app, pages)
  return pages
}

/**
 * Whether a page `session` may open places an `openEmailExport` action
 * admitting `send` (see the module header). `false` for an app that declares
 * no such action: the route then answers as a table that does not exist.
 */
export const pageDeclaresEmailExport = (
  app: App,
  send: EmailExportSend,
  session: SessionInfo | undefined
): boolean => {
  const pages = pagesWithAnyAction(app)
  if (pages.length === 0) return false
  return sessionReachesPageBinding(app, bindsSend(app, send), session, pages)
}
