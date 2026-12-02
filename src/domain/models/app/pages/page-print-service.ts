/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { isQueryView } from '@/domain/models/app/tables/views/view-read-service'
import type { App } from '@/domain/models/app'

/**
 * What a page's `openPrint` button names, read by its render gate, its link
 * and the print document's route, so the three cannot disagree on which table
 * and view a button prints. Pure.
 */

/** The set-up keys an `openPrint` action carries into the print document's address. */
const SETUP_KEYS = [
  'layout',
  'title',
  'paper',
  'orientation',
  'margins',
  'scale',
  'gridlines',
  'pageNumbers',
  'onePerPage',
] as const

/** What an `openPrint` action names, as authored. */
export interface PrintAction {
  readonly table: string
  readonly view?: string
  /** The action's set-up keys, each as the query parameter it is written as. */
  readonly setup: Readonly<Record<string, string>>
}

type Table = NonNullable<App['tables']>[number]
type View = NonNullable<Table['views']>[number]

/** The `openPrint` action an action value is, or `undefined`. */
export const asPrintAction = (value: unknown): PrintAction | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const fields = value as Readonly<Record<string, unknown>>
  if (fields['action'] !== 'openPrint' || typeof fields['table'] !== 'string') return undefined
  const setup = Object.fromEntries(
    SETUP_KEYS.flatMap((key) => {
      const given = fields[key]
      return typeof given === 'string' || typeof given === 'number' || typeof given === 'boolean'
        ? [[key, String(given)]]
        : []
    })
  )
  return {
    table: fields['table'],
    ...(typeof fields['view'] === 'string' ? { view: fields['view'] } : {}),
    setup,
  }
}

/** The `openPrint` action a component node carries as its own `action`. */
export const openPrintActionOf = (node: unknown): PrintAction | undefined =>
  typeof node === 'object' && node !== null
    ? asPrintAction((node as { readonly action?: unknown }).action)
    : undefined

/**
 * The view a print names, by its id first, then by its name: the ONE reading
 * the print button's gate, its address and the print document's route share,
 * so a key that is one view's id and another's name picks the same view in
 * all three. A view written as a query is never found: it is never served as
 * records.
 */
export const resolvePrintView = (table: Table, key: string): View | undefined => {
  const view =
    table.views?.find((candidate) => String(candidate.id) === key) ??
    table.views?.find((candidate) => candidate.name === key)
  return view === undefined || isQueryView(view) ? undefined : view
}

/**
 * The table and view an action names, resolved as the print document's route
 * resolves them: `undefined` when either names nothing the config declares
 * (or a view written as a query), so no button is drawn for it.
 */
export const resolvePrintAction = (
  app: App,
  action: PrintAction
): { readonly table: Table; readonly view: View | undefined } | undefined => {
  const table = findTableByIdOrName(app.tables, action.table)
  if (table === undefined) return undefined
  if (action.view === undefined) return { table, view: undefined }
  const view = resolvePrintView(table, action.view)
  return view === undefined ? undefined : { table, view }
}

/** Every `openPrint` action held anywhere in `value`. */
const printActionsIn = (value: unknown): readonly PrintAction[] => {
  if (value === null || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap(printActionsIn)
  const own = asPrintAction(value)
  const nested = Object.values(value as Readonly<Record<string, unknown>>).flatMap(printActionsIn)
  return own === undefined ? nested : [own, ...nested]
}

/** Per config, the titles each table's `openPrint` actions declare; a reload builds a new `App`. */
const titlesByApp = new WeakMap<App, ReadonlyMap<string, ReadonlySet<string>>>()

const declaredTitles = (app: App): ReadonlyMap<string, ReadonlySet<string>> => {
  const cached = titlesByApp.get(app)
  if (cached !== undefined) return cached
  const pairs = printActionsIn([app.pages ?? [], app.components ?? []]).flatMap((action) => {
    const table = findTableByIdOrName(app.tables, action.table)
    const { title } = action.setup
    return table === undefined || title === undefined ? [] : [[table.name, title] as const]
  })
  const titles = new Map(
    [...new Set(pairs.map(([table]) => table))].map((table) => [
      table,
      new Set(pairs.filter(([name]) => name === table).map(([, title]) => title)),
    ])
  )
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  titlesByApp.set(app, titles)
  return titles
}

/**
 * Whether some `openPrint` action of the app declares `title` for `tableName`.
 * The print document prints a title from its address only then: a title is the
 * author's words, never one an address makes up.
 */
export const isDeclaredPrintTitle = (app: App, tableName: string, title: string): boolean =>
  declaredTitles(app).get(tableName)?.has(title) === true
