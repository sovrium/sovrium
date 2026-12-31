/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The load-time refusal of a page's email export button (`openEmailExport`)
 * whose `view` names a view written as a query: such a view is never served as
 * records, so the button would send nothing its author meant. A view or a table
 * the config does not declare is left to the button's own resolution, which
 * does not draw it.
 *
 * Reads the config as written (`raw`), as the other page rules do. Pure.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { queryViewReadRefusal } from '@/domain/models/app/tables/views/query-view-validation'
import { findDeclaredView, isQueryView } from '@/domain/models/app/tables/views/view-read-service'

type Rec = Readonly<Record<string, unknown>>

/** A view as written, by the keys it is named by and the SQL it may be written as. */
interface DeclaredView {
  readonly id: string | number
  readonly name: string
  readonly query?: unknown
}

const arrayOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/** Every action of `verb` held anywhere in `value`. */
const actionsIn = (value: unknown, verb: string): readonly Rec[] => {
  if (Array.isArray(value)) return value.flatMap((item) => actionsIn(item, verb))
  if (!isRecord(value)) return []
  const own = value['action'] === verb ? [value] : []
  return [...own, ...Object.values(value).flatMap((item) => actionsIn(item, verb))]
}

/** The refusal of one action of `page`, or none. */
const refusalOf = (config: Rec, page: string, action: Rec, verb: string): readonly string[] => {
  const { table: tableKey, view: viewKey } = action
  if (typeof tableKey !== 'string' || typeof viewKey !== 'string') return []
  const table = arrayOf(config['tables'])
    .filter(isRecord)
    .find((candidate) => candidate['name'] === tableKey || String(candidate['id']) === tableKey)
  if (table === undefined || typeof table['name'] !== 'string') return []
  const views = arrayOf(table['views']).filter(
    (candidate): candidate is DeclaredView =>
      isRecord(candidate) &&
      (typeof candidate['id'] === 'string' || typeof candidate['id'] === 'number') &&
      typeof candidate['name'] === 'string'
  )
  const view = findDeclaredView(views, viewKey)
  return view !== undefined && isQueryView(view)
    ? [queryViewReadRefusal(`Page '${page}': ${verb}.view`, view.id, table['name'])]
    : []
}

/**
 * Every refusal of every page button of `verb` naming a view written as a
 * query, in page order. The email export's and the print document's buttons
 * share it: neither is ever served such a view.
 */
export const validateQueryViewActions = (config: unknown, verb: string): readonly string[] => {
  if (!isRecord(config)) return []
  return arrayOf(config['pages'])
    .filter(isRecord)
    .flatMap((page) => {
      const name = typeof page['name'] === 'string' ? page['name'] : String(page['path'] ?? '')
      return actionsIn(page, verb).flatMap((action) => refusalOf(config, name, action, verb))
    })
}

/** Every refusal of every page email export button, in page order. */
export const validatePageEmailExports = (config: unknown): readonly string[] =>
  validateQueryViewActions(config, 'openEmailExport')
